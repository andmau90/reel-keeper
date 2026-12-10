import Fastify from 'fastify';
import { lstat, readFile, realpath } from 'node:fs/promises';
import {
  basename,
  extname,
  resolve,
  relative,
  sep,
  isAbsolute,
} from 'node:path';
import {
  ApiErrorResponseSchema,
  ApiHealthResponseSchema,
  ApiHistoryResponseSchema,
  ApiHistoryUndoRequestSchema,
  ApiHistoryUndoResponseSchema,
  ApiInboxItemSchema,
  ApiInboxListResponseSchema,
  ApiLibraryResponseSchema,
  ApiMovieMetadataEditRequestSchema,
  ApiMovieMetadataEditResponseSchema,
  ApiMovieMetadataRefreshRequestSchema,
  ApiMovieMetadataRefreshResponseSchema,
  ApiMovieMetadataResponseSchema,
} from '@reelkeeper/shared';
import type { SqliteDatabase } from './db/connection.js';
import type { InboxEventBus } from './inbox-events.js';
import {
  getInboxItem,
  InboxRematchError,
  listInboxItems,
  rematchInboxItem,
} from './filesystem/library-watcher.js';
import type {
  InboxItem,
  LibraryWatcher,
} from './filesystem/library-watcher.js';
import { scanLibrary } from './filesystem/library-scanner.js';
import type { MovieSearchProvider } from './recognizer.js';
import type { MovieMetadataWriter } from './filesystem/metadata-writer.js';
import type { OperationExecutor } from './filesystem/operation-executor.js';
import { readKodiNfo } from './kodi-nfo.js';
import { formatMovieFolderName, planMove } from '@reelkeeper/core';
import type { MovieMovePlan } from '@reelkeeper/core';

/**
 * Dependencies used by the API and its server lifecycle.
 */
export interface ServerOptions {
  /** SQLite database containing persistent inbox items. */
  database?: SqliteDatabase;
  /** Event bus used to stream watcher updates to browser clients. */
  inboxEvents?: InboxEventBus;
  /** Optional watcher started and stopped with the Fastify server. */
  watcher?: Pick<LibraryWatcher, 'start' | 'stop'>;
  /** Root scanned by the Library page and rematch operation. */
  libraryRoot?: string;
  /** Provider used when the user explicitly rematches an inbox item. */
  searchProvider?: MovieSearchProvider;
  /** Approval-gated writer used by the manual metadata editor. */
  metadataWriter?: Pick<MovieMetadataWriter, 'read' | 'edit'> &
    Partial<Pick<MovieMetadataWriter, 'refresh'>>;
  /** Reversible operation log used by history and undo endpoints. */
  operationExecutor?: Pick<
    OperationExecutor,
    'executePlan' | 'listHistory' | 'undoBatch'
  >;
}

/**
 * Creates the Fastify application without starting a network listener.
 *
 * @param options Database, event bus, and optional watcher dependencies.
 * @returns A configured Fastify instance.
 */
export function createServer(options: ServerOptions = {}) {
  const server = Fastify({ logger: true });

  server.get('/api/health', async () =>
    ApiHealthResponseSchema.parse({ status: 'ok' }),
  );

  server.get('/api/inbox', async (_request, reply) => {
    if (!options.database) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Inbox database is not configured.',
        }),
      );
    }

    return ApiInboxListResponseSchema.parse({
      items: listInboxItems(options.database).map(toApiInboxItem),
    });
  });

  server.get<{ Params: { id: string } }>(
    '/api/inbox/:id',
    async (request, reply) => {
      if (!options.database) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Inbox database is not configured.',
          }),
        );
      }

      const item = getInboxItem(options.database, request.params.id);
      if (!item) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item not found.' }),
          );
      }
      return ApiInboxItemSchema.parse(toApiInboxItem(item));
    },
  );

  server.get<{ Params: { id: string } }>(
    '/api/inbox/:id/metadata',
    async (request, reply) => {
      if (!options.database || !options.metadataWriter) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Manual metadata editing is not configured.',
          }),
        );
      }

      const item = getInboxItem(options.database, request.params.id);
      if (!item) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item not found.' }),
          );
      }
      if (!item.videoPath) {
        return reply.code(409).send(
          ApiErrorResponseSchema.parse({
            error: 'This inbox item has no single movie video to edit.',
          }),
        );
      }

      const current = await options.metadataWriter.read(item.videoPath);
      return ApiMovieMetadataResponseSchema.parse(current);
    },
  );

  server.put<{ Params: { id: string }; Body: unknown }>(
    '/api/inbox/:id/metadata',
    async (request, reply) => {
      if (!options.database || !options.metadataWriter) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Manual metadata editing is not configured.',
          }),
        );
      }

      const parsed = ApiMovieMetadataEditRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'A valid metadata edit and explicit approval are required.',
          }),
        );
      }

      const item = getInboxItem(options.database, request.params.id);
      if (!item) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item not found.' }),
          );
      }
      if (!item.videoPath) {
        return reply.code(409).send(
          ApiErrorResponseSchema.parse({
            error: 'This inbox item has no single movie video to edit.',
          }),
        );
      }
      if (
        !item.candidates.some(
          (candidate) => candidate.candidate.id === parsed.data.tmdbId,
        )
      ) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'The TMDB match must be one of this item’s candidates.',
          }),
        );
      }

      const activity = options.inboxEvents?.beginActivity(
        'saving',
        item.videoPath,
      );
      try {
        const result = await options.metadataWriter.edit(
          {
            tmdbId: parsed.data.tmdbId,
            videoPath: item.videoPath,
            metadata: parsed.data.metadata,
            lockedFields: parsed.data.lockedFields,
          },
          parsed.data.approved,
        );
        const updatedItem = getInboxItem(options.database, item.id);
        if (updatedItem) {
          options.inboxEvents?.publish(updatedItem);
        }
        return ApiMovieMetadataEditResponseSchema.parse({
          batchId: result.batch.batchId,
          current: result.current,
        });
      } finally {
        activity?.finish();
      }
    },
  );

  server.get('/api/library', async (_request, reply) => {
    if (!options.database || !options.libraryRoot) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Library scan is not configured.',
        }),
      );
    }

    const scan = await scanLibrary(options.libraryRoot);
    const folders = await Promise.all(
      scan.entries
        .filter((entry) => entry.kind === 'existing_folder')
        .map(async (entry) => {
          const sourcePath =
            entry.videoPaths.length === 1
              ? (entry.videoPaths[0] ?? entry.folderPath)
              : entry.folderPath;
          const inboxItem = options.database
            ?.prepare<[string], { id: string }>(
              'SELECT id FROM inbox_items WHERE source_path = ?',
            )
            .get(sourcePath);
          const posterName = entry.companions.find((name) =>
            /poster\.(?:jpe?g|png|webp)$/i.test(basename(name)),
          );
          const metadata = await readLibraryMetadata(
            options.libraryRoot!,
            entry.folderPath,
            entry.videoPaths,
          );
          return {
            folderPath: entry.folderPath,
            videoPaths: entry.videoPaths,
            companions: entry.companions,
            inboxItemId: inboxItem?.id ?? null,
            posterUrl: posterName
              ? `/api/library/artwork?folderPath=${encodeURIComponent(entry.folderPath)}&name=${encodeURIComponent(basename(posterName))}`
              : null,
            title: metadata?.title ?? null,
            plot: metadata?.plot ?? null,
          };
        }),
    );
    const looseFiles = await Promise.all(
      scan.entries
        .filter((entry) => entry.kind === 'loose_file')
        .map(async (entry) => {
          const inboxItem = options.database
            ?.prepare<[string], { id: string }>(
              'SELECT id FROM inbox_items WHERE source_path = ?',
            )
            .get(entry.sourcePath);
          const stem = entry.sourcePath.slice(
            0,
            entry.sourcePath.length - (extname(entry.sourcePath).length || 0),
          );
          const posterName = entry.companions.find((name) =>
            new RegExp(
              `^${escapeRegExp(stem)}-(?:poster)\\.(?:jpe?g|png|webp)$`,
              'i',
            ).test(basename(name)),
          );
          const metadata = await readLooseLibraryMetadata(
            options.libraryRoot!,
            entry.sourcePath,
          );
          return {
            videoPath: entry.sourcePath,
            companions: entry.companions,
            inboxItemId: inboxItem?.id ?? null,
            posterUrl: posterName
              ? `/api/library/artwork?folderPath=.&name=${encodeURIComponent(basename(posterName))}`
              : null,
            title: metadata?.title ?? null,
            plot: metadata?.plot ?? null,
          };
        }),
    );

    return ApiLibraryResponseSchema.parse({ folders, looseFiles });
  });

  server.get<{ Querystring: { folderPath?: string; name?: string } }>(
    '/api/library/artwork',
    async (request, reply) => {
      if (!options.libraryRoot) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Library artwork is not configured.',
          }),
        );
      }
      const folderPath = request.query.folderPath;
      const name = request.query.name;
      if (
        !folderPath ||
        !name ||
        (folderPath !== '.' &&
          (folderPath.includes('\\') ||
            folderPath.includes('/') ||
            folderPath === '..')) ||
        !/^(?:poster|.+-poster)\.(?:jpe?g|png|webp)$/i.test(name)
      ) {
        return reply
          .code(404)
          .send(ApiErrorResponseSchema.parse({ error: 'Artwork not found.' }));
      }
      const root = await realpath(options.libraryRoot);
      const absolute = resolve(root, folderPath, name);
      const fromRoot = relative(root, absolute);
      if (
        fromRoot === '..' ||
        fromRoot.startsWith(`..${sep}`) ||
        isAbsolute(fromRoot)
      ) {
        return reply
          .code(404)
          .send(ApiErrorResponseSchema.parse({ error: 'Artwork not found.' }));
      }
      try {
        const info = await lstat(absolute);
        if (info.isSymbolicLink() || !info.isFile()) {
          throw new Error('Not a regular file.');
        }
        const bytes = await readFile(absolute);
        const extension = extname(name).toLowerCase();
        reply.type(
          extension === '.png'
            ? 'image/png'
            : extension === '.webp'
              ? 'image/webp'
              : 'image/jpeg',
        );
        return reply.send(bytes);
      } catch {
        return reply
          .code(404)
          .send(ApiErrorResponseSchema.parse({ error: 'Artwork not found.' }));
      }
    },
  );

  server.post<{ Params: { id: string } }>(
    '/api/inbox/:id/rematch',
    async (request, reply) => {
      if (
        !options.database ||
        !options.libraryRoot ||
        !options.searchProvider
      ) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Inbox rematching is not configured.',
          }),
        );
      }

      const sourceItem = getInboxItem(options.database, request.params.id);
      const activity = sourceItem
        ? options.inboxEvents?.beginActivity(
            'analyzing',
            sourceItem.videoPath ?? sourceItem.sourcePath,
          )
        : undefined;
      try {
        const item = await rematchInboxItem(
          options.database,
          options.libraryRoot,
          request.params.id,
          options.searchProvider,
        );
        options.inboxEvents?.publish(item);
        return ApiInboxItemSchema.parse(toApiInboxItem(item));
      } catch (error) {
        if (error instanceof InboxRematchError) {
          return reply
            .code(error.statusCode)
            .send(ApiErrorResponseSchema.parse({ error: error.message }));
        }
        throw error;
      } finally {
        activity?.finish();
      }
    },
  );

  server.post<{ Params: { id: string }; Body: unknown }>(
    '/api/inbox/:id/accept',
    async (request, reply) => {
      const parsed = ApiMovieMetadataRefreshRequestSchema.safeParse(
        request.body,
      );
      if (!parsed.success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'A TMDB candidate and explicit approval are required.',
          }),
        );
      }
      if (
        !options.database ||
        !options.libraryRoot ||
        !options.metadataWriter ||
        !options.metadataWriter.refresh
      ) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Metadata acceptance is not configured.',
          }),
        );
      }

      const item = getInboxItem(options.database, request.params.id);
      if (!item) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item not found.' }),
          );
      }
      if (!item.videoPath) {
        return reply.code(409).send(
          ApiErrorResponseSchema.parse({
            error: 'This inbox item has no single movie video to accept.',
          }),
        );
      }
      if (
        !item.candidates.some(
          (candidate) => candidate.candidate.id === parsed.data.tmdbId,
        )
      ) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'The TMDB match must be one of this item’s candidates.',
          }),
        );
      }

      const result = await acceptInboxCandidate(
        {
          database: options.database,
          libraryRoot: options.libraryRoot,
          metadataWriter: options.metadataWriter,
          operationExecutor: options.operationExecutor,
          inboxEvents: options.inboxEvents,
        },
        item,
        parsed.data,
      );
      const updatedItem = getInboxItem(options.database, item.id);
      if (updatedItem) {
        options.inboxEvents?.publish(updatedItem);
      }
      return result;
    },
  );

  server.get('/api/history', async (_request, reply) => {
    if (!options.operationExecutor) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Operation history is not configured.',
        }),
      );
    }

    return ApiHistoryResponseSchema.parse({
      batches: options.operationExecutor.listHistory(),
    });
  });

  server.post<{ Params: { id: string }; Body: unknown }>(
    '/api/history/:id/undo',
    async (request, reply) => {
      if (!options.operationExecutor) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Operation history is not configured.',
          }),
        );
      }
      if (!ApiHistoryUndoRequestSchema.safeParse(request.body).success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'Explicit approval is required before undoing operations.',
          }),
        );
      }

      const history = options.operationExecutor.listHistory();
      const batch = history.find((entry) => entry.id === request.params.id);
      if (!batch) {
        return reply.code(404).send(
          ApiErrorResponseSchema.parse({
            error: 'Operation batch was not found.',
          }),
        );
      }
      if (batch.status !== 'completed' && batch.status !== 'partial_undo') {
        return reply.code(409).send(
          ApiErrorResponseSchema.parse({
            error: `Operation batch cannot be undone from ${batch.status}.`,
          }),
        );
      }

      const result = await options.operationExecutor.undoBatch(batch.id);
      if (options.database) {
        for (const item of listInboxItems(options.database)) {
          options.inboxEvents?.publish(item);
        }
      }
      return ApiHistoryUndoResponseSchema.parse(result);
    },
  );

  server.get('/api/events', (request, reply) => {
    if (!options.database || !options.inboxEvents) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Inbox event stream is not configured.',
        }),
      );
    }

    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream; charset=utf-8',
      'X-Accel-Buffering': 'no',
    });

    const send = (event: string, data: unknown) => {
      if (!response.destroyed) {
        response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };
    const unsubscribe = options.inboxEvents.subscribe((item) => {
      send('inbox.updated', toApiInboxItem(item));
    });
    const unsubscribeActivity = options.inboxEvents.subscribeActivity(
      (activity) => {
        send('activity.updated', activity);
      },
    );
    const heartbeat = setInterval(() => {
      if (!response.destroyed) {
        response.write(': heartbeat\n\n');
      }
    }, 15_000);
    let closed = false;
    const cleanup = () => {
      if (closed) {
        return;
      }
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      unsubscribeActivity();
      request.raw.off('close', cleanup);
      response.off('close', cleanup);
    };
    request.raw.on('close', cleanup);
    response.on('close', cleanup);

    send(
      'inbox.snapshot',
      ApiInboxListResponseSchema.parse({
        items: listInboxItems(options.database).map(toApiInboxItem),
      }),
    );
    send('activity.updated', options.inboxEvents.getActivity());
    return reply;
  });

  if (options.watcher) {
    server.addHook('onReady', async () => {
      await options.watcher?.start();
    });
    server.addHook('onClose', async () => {
      await options.watcher?.stop();
    });
  }

  return server;
}

function toApiInboxItem(item: InboxItem) {
  return ApiInboxItemSchema.parse({
    id: item.id,
    sourcePath: item.sourcePath,
    videoPath: item.videoPath,
    status: item.status,
    accepted: item.accepted,
    acceptedTmdbId: item.acceptedTmdbId,
    parsedTitle: item.parsedTitle,
    parsedYear: item.parsedYear,
    candidates: item.candidates,
    reviewReason: item.reviewReason,
    errorMessage: item.errorMessage,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    lastSeenAt: item.lastSeenAt,
  });
}

async function readLibraryMetadata(
  libraryRoot: string,
  folderPath: string,
  videoPaths: string[],
): Promise<{ title: string; plot: string } | null> {
  if (videoPaths.length !== 1) {
    return null;
  }
  const videoName = basename(videoPaths[0] ?? '');
  if (!videoName) {
    return null;
  }
  const stem = videoName.slice(
    0,
    videoName.length - (extname(videoName).length || 0),
  );
  const nfoPath = resolve(libraryRoot, folderPath, `${stem}.nfo`);
  try {
    const info = await lstat(nfoPath);
    if (info.isSymbolicLink() || !info.isFile()) {
      return null;
    }
    const document = readKodiNfo(await readFile(nfoPath, 'utf8'));
    return {
      title: document.metadata.title,
      plot: document.metadata.plot,
    };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function readLooseLibraryMetadata(
  libraryRoot: string,
  videoPath: string,
): Promise<{ title: string; plot: string } | null> {
  const stem = videoPath.slice(
    0,
    videoPath.length - (extname(videoPath).length || 0),
  );
  const nfoPath = resolve(libraryRoot, `${stem}.nfo`);
  try {
    const info = await lstat(nfoPath);
    if (info.isSymbolicLink() || !info.isFile()) {
      return null;
    }
    const document = readKodiNfo(await readFile(nfoPath, 'utf8'));
    return {
      title: document.metadata.title,
      plot: document.metadata.plot,
    };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Applies the same metadata and organization flow for manual and automatic acceptance.
 *
 * @param options Persistence and filesystem services.
 * @param item Recognized inbox item.
 * @param request Approved candidate and write options.
 * @returns Metadata and organization results.
 */
export async function acceptInboxCandidate(
  options: {
    database: SqliteDatabase;
    libraryRoot: string;
    metadataWriter: NonNullable<ServerOptions['metadataWriter']>;
    operationExecutor?: ServerOptions['operationExecutor'];
    inboxEvents?: InboxEventBus;
  },
  item: InboxItem,
  request: {
    tmdbId: number;
    approved: true;
    organize?: boolean;
    replaceArtwork?: boolean;
  },
) {
  if (!item.videoPath || !options.metadataWriter.refresh) {
    throw new Error(
      'Metadata acceptance requires an available movie video and writer.',
    );
  }
  const activity = options.inboxEvents?.beginActivity('saving', item.videoPath);
  try {
    const batch = await options.metadataWriter.refresh(
      {
        tmdbId: request.tmdbId,
        videoPath: item.videoPath,
        replaceArtwork: request.replaceArtwork,
      },
      request.approved,
    );
    let moveBatchId: string | null = null;
    let moveStatus: 'moved' | 'no_op' | 'review' = 'no_op';
    if ((request.organize ?? true) && options.operationExecutor) {
      activity?.update('organizing');
      try {
        const organization = await organizeInboxItem(
          options.database,
          options.libraryRoot,
          options.operationExecutor,
          item,
          request.tmdbId,
        );
        moveBatchId = organization.batchId;
        moveStatus = organization.status;
      } catch (error) {
        try {
          await options.operationExecutor.undoBatch(batch.batchId);
        } catch (undoError) {
          throw new AggregateError(
            [error, undoError],
            'Organization failed and metadata writes could not be rolled back.',
            { cause: undoError },
          );
        }
        throw error;
      }
    } else if (request.organize ?? true) {
      moveStatus = 'review';
    }
    const currentItem = getInboxItem(options.database, item.id);
    const current = await options.metadataWriter.read(
      currentItem?.videoPath ?? item.videoPath,
    );
    return ApiMovieMetadataRefreshResponseSchema.parse({
      batchId: batch.batchId,
      current,
      moveBatchId,
      moveStatus,
    });
  } finally {
    activity?.finish();
  }
}

async function organizeInboxItem(
  database: SqliteDatabase,
  libraryRoot: string,
  executor: Pick<OperationExecutor, 'executePlan' | 'undoBatch'>,
  item: InboxItem,
  tmdbId: number,
): Promise<{
  batchId: string | null;
  status: 'moved' | 'no_op' | 'review';
}> {
  const candidate = item.candidates.find(
    (entry) => entry.candidate.id === tmdbId,
  );
  if (!candidate) {
    return { batchId: null, status: 'review' };
  }
  if (candidate.candidate.year == null) {
    return { batchId: null, status: 'review' };
  }

  const folderName = formatMovieFolderName(
    candidate.candidate.title,
    candidate.candidate.year,
  );
  if (!folderName) {
    return { batchId: null, status: 'review' };
  }

  const scan = await scanLibrary(libraryRoot);
  const entry = scan.entries.find((entry) =>
    entry.kind === 'loose_file'
      ? entry.sourcePath === item.sourcePath
      : entry.folderPath === item.sourcePath ||
        entry.videoPaths.includes(item.videoPath ?? ''),
  );

  let plan: MovieMovePlan;
  if (!entry) {
    return { batchId: null, status: 'review' };
  }
  if (entry.kind === 'loose_file') {
    const stem = removeVideoExtension(entry.sourcePath);
    const companions = [
      ...entry.companions,
      ...(
        await Promise.all(
          [`${stem}-poster.jpg`, `${stem}-fanart.jpg`].map(async (name) =>
            (await regularFileExists(resolve(libraryRoot, name))) ? name : null,
          ),
        )
      ).filter((name): name is string => name !== null),
    ];
    plan = planMove({
      kind: 'loose_file',
      sourcePath: entry.sourcePath,
      companions,
      existingPaths: scan.existingPaths,
      movie: {
        title: candidate.candidate.title,
        year: candidate.candidate.year,
      },
    });
  } else {
    plan = planMove({
      kind: 'existing_folder',
      folderPath: entry.folderPath,
      videoPaths: entry.videoPaths,
      companions: entry.companions,
      existingPaths: scan.existingPaths,
      movie: {
        title: candidate.candidate.title,
        year: candidate.candidate.year,
      },
    });
  }

  if (plan.status === 'no_op') {
    return { batchId: null, status: 'no_op' };
  }
  if (plan.status !== 'ready') {
    return { batchId: null, status: 'review' };
  }

  const result = await executor.executePlan(plan, true);
  const extension = item.videoPath ? extname(item.videoPath) : '';
  const targetVideoPath = `${folderName}/${folderName}${extension}`;

  const previousState = item.videoPath
    ? database
        .prepare<
          [string],
          {
            tmdb_id: number;
            locked_fields: string;
            updated_at: string;
          }
        >(
          `SELECT tmdb_id, locked_fields, updated_at
           FROM movie_metadata_state
           WHERE video_path = ?`,
        )
        .get(item.videoPath)
    : undefined;

  try {
    const info = await lstat(resolve(libraryRoot, targetVideoPath));
    const newSignature = JSON.stringify([
      { path: targetVideoPath, size: info.size, mtimeMs: info.mtimeMs },
    ]);
    const persistOrganization = database.transaction(() => {
      database
        .prepare(
          `INSERT INTO inbox_move_history
           (batch_id, inbox_id, previous_source_path, previous_video_path,
            previous_file_signature, previous_status, previous_stable_intervals)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          result.batchId,
          item.id,
          item.sourcePath,
          item.videoPath,
          item.fileSignature,
          item.status,
          item.stableIntervals,
        );

      if (item.videoPath) {
        database
          .prepare(
            `INSERT INTO metadata_state_history
             (batch_id, video_path, previous_tmdb_id,
              previous_locked_fields, previous_updated_at, current_video_path)
           VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            result.batchId,
            item.videoPath,
            previousState?.tmdb_id ?? null,
            previousState?.locked_fields ?? null,
            previousState?.updated_at ?? null,
            targetVideoPath,
          );
      }

      if (previousState) {
        database
          .prepare('DELETE FROM movie_metadata_state WHERE video_path = ?')
          .run(item.videoPath);
        database
          .prepare(
            `INSERT INTO movie_metadata_state
             (video_path, tmdb_id, locked_fields, updated_at)
           VALUES (?, ?, ?, ?)`,
          )
          .run(
            targetVideoPath,
            previousState.tmdb_id,
            previousState.locked_fields,
            previousState.updated_at,
          );
      }

      database
        .prepare(
          `UPDATE inbox_items
         SET source_path = ?, video_path = ?, file_signature = ?,
             stable_intervals = 3, status = 'candidates_found',
             updated_at = ?, last_seen_at = ?
         WHERE id = ?`,
        )
        .run(
          targetVideoPath,
          targetVideoPath,
          newSignature,
          new Date().toISOString(),
          new Date().toISOString(),
          item.id,
        );
    });
    persistOrganization();
  } catch (error) {
    try {
      await executor.undoBatch(result.batchId);
    } catch (undoError) {
      throw new AggregateError(
        [error, undoError],
        'Organization state could not be saved and the move could not be undone.',
        { cause: undoError },
      );
    }
    throw error;
  }

  return { batchId: result.batchId, status: 'moved' };
}

function removeVideoExtension(path: string): string {
  const name = basename(path);
  const extension = extname(name);
  return extension ? name.slice(0, -extension.length) : name;
}

async function regularFileExists(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isFile() && !info.isSymbolicLink();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}
