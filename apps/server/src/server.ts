/**
 * Process entry point. Opens the SQLite database(s), reconciles interrupted
 * operation batches, then wires the TMDB client, watcher, metadata writer and
 * HTTP server (one library, or two when a separate TV root is configured).
 * Exits with code 75 to ask the supervisor for a restart.
 */
import { join } from 'node:path';
import { acceptInboxCandidate, createServer } from './index.js';
import { createMultiLibraryServer } from './multi-library.js';
import { loadRuntimeSettings, ServerSettings } from './settings.js';
import {
  openDatabase,
  resetDatabase as clearDatabase,
  type SqliteDatabase,
} from './db/connection.js';
import { SqliteTmdbSearchCache } from './db/tmdb-search-cache.js';
import { MovieMetadataWriter } from './filesystem/metadata-writer.js';
import { OperationExecutor } from './filesystem/operation-executor.js';
import { LibraryWatcher } from './filesystem/library-watcher.js';
import { InboxEventBus } from './inbox-events.js';
import { TmdbClient } from './tmdb-client.js';

/** Summarizes an error; DOMException would otherwise log every legacy constant. */
function describeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { message: String(error) };
  return {
    name: error.name,
    message: error.message,
    ...('code' in error ? { code: error.code } : {}),
    ...(error.cause ? { cause: describeError(error.cause) } : {}),
  };
}

async function runServer(): Promise<void> {
  const runtime = loadRuntimeSettings();
  const { config, accessToken } = runtime;
  if (!accessToken) {
    throw new Error('TMDB_ACCESS_TOKEN must be configured.');
  }

  const database = openDatabase(config.dataDirectory);
  const tvDatabase = config.tvLibraryRoot
    ? openDatabase(join(config.dataDirectory, 'tv'))
    : undefined;
  let server:
    | ReturnType<typeof createServer>
    | ReturnType<typeof createMultiLibraryServer>
    | undefined;
  let shutdownPromise: Promise<void> | undefined;
  // Idempotent: concurrent callers share one shutdown; exit code 75 means restart.
  const shutdown = (
    restart = false,
    clearApplicationState = false,
  ): Promise<void> => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        try {
          await server?.close();
          if (clearApplicationState) {
            clearDatabase(database);
            if (tvDatabase) clearDatabase(tvDatabase);
          }
          database.close();
          tvDatabase?.close();
          process.exitCode = restart ? 75 : 0;
        } catch (error) {
          process.exitCode = 1;
          throw error;
        } finally {
          if (process.connected) process.disconnect();
        }
      })();
    }
    return shutdownPromise;
  };
  try {
    const settings = new ServerSettings(database, runtime, tvDatabase);
    const inboxEvents = new InboxEventBus();
    const tmdb = new TmdbClient({
      accessToken,
      cache: new SqliteTmdbSearchCache(database),
    });
    const buildLibrary = async (
      libraryDatabase: SqliteDatabase,
      libraryRoot: string,
      dataDirectory: string,
      label: string,
    ) => {
      const operationExecutor = new OperationExecutor(
        libraryDatabase,
        libraryRoot,
        dataDirectory,
      );
      const recovery = await operationExecutor.reconcileInterruptedBatches();
      if (recovery.recovered > 0 || recovery.partial > 0) {
        console.warn(
          `Operation recovery (${label}): ${recovery.recovered} recovered, ${recovery.partial} partial.`,
        );
      }
      const metadataWriter = new MovieMetadataWriter(
        libraryDatabase,
        libraryRoot,
        tmdb,
        operationExecutor,
      );
      const watcher = new LibraryWatcher({
        database: libraryDatabase,
        inboxEvents,
        libraryRoot,
        provider: tmdb,
        pollIntervalMs: config.watcherPollIntervalMs,
        stablePolls: config.watcherStablePolls,
        paused: runtime.paused,
        automaticWrites: runtime.automaticWrites,
        exclusions: runtime.exclusions,
        acceptCandidate: async (item, tmdbId) => {
          const result = await acceptInboxCandidate(
            {
              database: libraryDatabase,
              libraryRoot,
              metadataWriter,
              operationExecutor,
              inboxEvents,
            },
            item,
            { tmdbId, approved: true, organize: true },
          );
          if (result.moveStatus === 'review') {
            await operationExecutor.undoBatch(result.batchId);
            throw new Error(
              'Movie organization requires manual review: check the year, layout, and destination conflicts.',
            );
          }
        },
        onInboxItemUpdated: (item) => inboxEvents.publish(item),
        onError: (error) => {
          server?.log.error(
            { err: describeError(error), library: label },
            'Library watcher error',
          );
        },
      });
      return {
        database: libraryDatabase,
        libraryRoot,
        operationExecutor,
        metadataWriter,
        watcher,
      };
    };
    const movies = await buildLibrary(
      database,
      config.libraryRoot,
      config.dataDirectory,
      'film',
    );
    const libraryOptions = (library: typeof movies) => ({
      movieDeletionEnabled: config.movieDeletionEnabled,
      inboxEvents,
      searchProvider: tmdb,
      ...library,
    });
    if (tvDatabase && config.tvLibraryRoot) {
      const tv = await buildLibrary(
        tvDatabase,
        config.tvLibraryRoot,
        join(config.dataDirectory, 'tv'),
        'serie TV',
      );
      server = createMultiLibraryServer({
        logger: true,
        accessPassword: config.accessPassword,
        inboxEvents,
        primary: {
          app: createServer({
            ...libraryOptions(movies),
            settings,
            restart:
              process.env.REELKEEPER_SUPERVISED === '1' && process.send
                ? () => shutdown(true)
                : undefined,
            resetDatabase:
              process.env.REELKEEPER_SUPERVISED === '1' && process.send
                ? () => shutdown(true, true)
                : undefined,
          }),
          ...movies,
        },
        secondary: { app: createServer(libraryOptions(tv)), ...tv },
      });
    } else {
      server = createServer({
        logger: true,
        accessPassword: config.accessPassword,
        ...libraryOptions(movies),
        restart:
          process.env.REELKEEPER_SUPERVISED === '1' && process.send
            ? () => shutdown(true)
            : undefined,
        resetDatabase:
          process.env.REELKEEPER_SUPERVISED === '1' && process.send
            ? () => shutdown(true, true)
            : undefined,
        settings,
      });
    }
    const address = await server.listen({
      host: config.listenHost,
      port: config.listenPort,
    });
    server.log.info({ address }, 'ReelKeeper server listening');

    const requestShutdown = () => {
      void shutdown().catch((error: unknown) => {
        console.error('ReelKeeper shutdown failed:', error);
        process.exitCode = 1;
      });
    };
    process.once('SIGINT', requestShutdown);
    process.once('SIGTERM', requestShutdown);
    process.on('message', (message: unknown) => {
      if (
        message &&
        typeof message === 'object' &&
        'type' in message &&
        message.type === 'shutdown'
      ) {
        requestShutdown();
      }
      if (
        message &&
        typeof message === 'object' &&
        'type' in message &&
        message.type === 'restart'
      ) {
        void shutdown(true).catch((error: unknown) => {
          console.error('ReelKeeper restart failed:', error);
          process.exitCode = 1;
        });
      }
    });
    process.once('disconnect', requestShutdown);
  } catch (error) {
    try {
      await server?.close();
    } catch (closeError) {
      database.close();
      tvDatabase?.close();
      throw new AggregateError(
        [error, closeError],
        'Server startup failed and Fastify cleanup also failed.',
        { cause: closeError },
      );
    }
    database.close();
    tvDatabase?.close();
    throw error;
  }
}

void runServer().catch((error: unknown) => {
  console.error('ReelKeeper server failed to start:', error);
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
