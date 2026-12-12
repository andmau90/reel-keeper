import { acceptInboxCandidate, createServer } from './index.js';
import { loadRuntimeSettings, ServerSettings } from './settings.js';
import { openDatabase } from './db/connection.js';
import { SqliteTmdbSearchCache } from './db/tmdb-search-cache.js';
import { MovieMetadataWriter } from './filesystem/metadata-writer.js';
import { OperationExecutor } from './filesystem/operation-executor.js';
import { LibraryWatcher } from './filesystem/library-watcher.js';
import { InboxEventBus } from './inbox-events.js';
import { TmdbClient } from './tmdb-client.js';

async function runServer(): Promise<void> {
  const runtime = loadRuntimeSettings();
  const { config, accessToken } = runtime;
  if (!accessToken) {
    throw new Error('TMDB_ACCESS_TOKEN must be configured.');
  }

  const database = openDatabase(config.dataDirectory);
  let server: ReturnType<typeof createServer> | undefined;
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = (restart = false): Promise<void> => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        try {
          await server?.close();
          database.close();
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
    const settings = new ServerSettings(database, runtime);
    const inboxEvents = new InboxEventBus();
    const tmdb = new TmdbClient({
      accessToken,
      cache: new SqliteTmdbSearchCache(database),
    });
    const operationExecutor = new OperationExecutor(
      database,
      config.libraryRoot,
      config.dataDirectory,
    );
    const recovery = await operationExecutor.reconcileInterruptedBatches();
    if (recovery.recovered > 0 || recovery.partial > 0) {
      console.warn(
        `Operation recovery: ${recovery.recovered} recovered, ${recovery.partial} partial.`,
      );
    }
    const metadataWriter = new MovieMetadataWriter(
      database,
      config.libraryRoot,
      tmdb,
      operationExecutor,
    );
    const watcher = new LibraryWatcher({
      database,
      inboxEvents,
      libraryRoot: config.libraryRoot,
      provider: tmdb,
      pollIntervalMs: config.watcherPollIntervalMs,
      stablePolls: config.watcherStablePolls,
      paused: runtime.paused,
      automaticWrites: runtime.automaticWrites,
      exclusions: runtime.exclusions,
      acceptCandidate: async (item, tmdbId) => {
        const result = await acceptInboxCandidate(
          {
            database,
            libraryRoot: config.libraryRoot,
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
        server?.log.error({ err: error }, 'Library watcher error');
      },
    });
    server = createServer({
      logger: true,
      accessPassword: config.accessPassword,
      movieDeletionEnabled: config.movieDeletionEnabled,
      restart:
        process.env.REELKEEPER_SUPERVISED === '1' && process.send
          ? () => shutdown(true)
          : undefined,
      settings,
      database,
      inboxEvents,
      libraryRoot: config.libraryRoot,
      searchProvider: tmdb,
      metadataWriter,
      operationExecutor,
      watcher,
    });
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
      throw new AggregateError(
        [error, closeError],
        'Server startup failed and Fastify cleanup also failed.',
        { cause: closeError },
      );
    }
    database.close();
    throw error;
  }
}

void runServer().catch((error: unknown) => {
  console.error('ReelKeeper server failed to start:', error);
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
