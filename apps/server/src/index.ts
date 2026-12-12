import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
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
  ApiLibraryCompanionDeleteRequestSchema,
  ApiLibraryCompanionDeleteResponseSchema,
  ApiLibraryMovieDeleteRequestSchema,
  ApiLibraryResponseSchema,
  ApiMovieMetadataEditRequestSchema,
  ApiMovieMetadataEditResponseSchema,
  ApiMovieMetadataRefreshRequestSchema,
  ApiMovieMetadataRefreshResponseSchema,
  ApiMovieMetadataResponseSchema,
  ApiSettingsResponseSchema,
  ApiSettingsUpdateRequestSchema,
  ApiServerRestartRequestSchema,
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
import {
  linkedCompanionsForVideo,
  scanLibrary,
} from './filesystem/library-scanner.js';
import { listLibrarySeries } from './filesystem/tv-library.js';
import { resolveSafeLibraryPath } from './filesystem/library-paths.js';
import type { MovieSearchProvider } from './recognizer.js';
import type { MovieMetadataWriter } from './filesystem/metadata-writer.js';
import { EpisodeReviewError } from './filesystem/metadata-writer.js';
import type { OperationExecutor } from './filesystem/operation-executor.js';
import { readKodiNfo } from './kodi-nfo.js';
import {
  formatMovieFolderName,
  formatMovieVideoName,
  planMove,
  parseEpisodeFilename,
} from '@reelkeeper/core';
import type { MovieMovePlan } from '@reelkeeper/core';
import { SettingsError, type ServerSettings } from './settings.js';

/**
 * Dependencies used by the API and its server lifecycle.
 */
export interface ServerOptions {
  /** Enables the approval-gated whole-movie removal endpoint. */
  movieDeletionEnabled?: boolean;
  /** Gracefully stops this process; the supervisor starts its replacement. */
  restart?: () => Promise<void>;
  /** Restart-only server settings with credential-redacted responses. */
  settings?: Pick<ServerSettings, 'get' | 'update'>;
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
    Partial<Pick<MovieMetadataWriter, 'refresh' | 'refreshEpisode'>>;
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
  const instanceId = randomUUID();
  let restarting = false;
  const eventStreams = new Set<import('node:http').ServerResponse>();
  const settingsResponse = () =>
    ApiSettingsResponseSchema.parse({
      ...options.settings?.get(),
      restartAvailable: Boolean(options.restart),
    });
  server.addHook('preClose', async () => {
    for (const stream of eventStreams) stream.end();
    eventStreams.clear();
  });

  server.get('/api/server/instance', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { instanceId };
  });

  server.post<{ Body: unknown }>(
    '/api/server/restart',
    {
      onResponse: async (_request, reply) => {
        if (reply.statusCode !== 202) return;
        setImmediate(() => {
          void options.restart?.().catch((error: unknown) => {
            server.log.error({ err: error }, 'Server restart failed.');
          });
        });
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!ApiServerRestartRequestSchema.safeParse(request.body).success) {
        return reply
          .code(400)
          .send({ error: 'Il riavvio richiede una conferma esplicita.' });
      }
      if (!options.restart) {
        return reply.code(503).send({
          error:
            'Riavvio non disponibile: avvia il server tramite il supervisore.',
        });
      }
      if (restarting) {
        return reply.code(409).send({ error: 'Riavvio già in corso.' });
      }
      restarting = true;
      return reply.code(202).send({ instanceId });
    },
  );

  server.get('/api/health', async () =>
    ApiHealthResponseSchema.parse({ status: 'ok' }),
  );

  server.get('/api/settings', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.settings) {
      return reply
        .code(503)
        .send({ error: 'Le impostazioni server non sono disponibili.' });
    }
    return settingsResponse();
  });

  server.put<{ Body: unknown }>(
    '/api/settings',
    {
      errorHandler: (error, request, reply) => {
        request.log.warn('Settings request rejected without logging its body.');
        const code =
          error.statusCode && error.statusCode >= 400 && error.statusCode < 500
            ? error.statusCode
            : 500;
        return reply.header('Cache-Control', 'no-store').code(code).send({
          error: 'Richiesta impostazioni non valida o non elaborabile.',
        });
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!options.settings) {
        return reply
          .code(503)
          .send({ error: 'Le impostazioni server non sono disponibili.' });
      }
      const parsed = ApiSettingsUpdateRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error:
            'Impostazioni non valide: verifica i percorsi, i tempi e la conferma.',
        });
      }
      try {
        options.settings.update(parsed.data);
        return settingsResponse();
      } catch (error) {
        if (error instanceof SettingsError) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        request.log.error('Server settings update failed.');
        return reply
          .code(500)
          .send({ error: 'Impossibile aggiornare le impostazioni server.' });
      }
    },
  );

  server.get<{ Querystring: { limit?: string; offset?: string } }>(
    '/api/inbox',
    async (request, reply) => {
      if (!options.database) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Inbox database is not configured.',
          }),
        );
      }

      const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(request.query.limit ?? '100', 10) || 100),
      );
      const offset = Math.max(
        0,
        Number.parseInt(request.query.offset ?? '0', 10) || 0,
      );
      const items = listInboxItems(options.database).slice(
        offset,
        offset + limit,
      );
      return ApiInboxListResponseSchema.parse({
        items: items.map(toApiInboxItem),
      });
    },
  );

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
        item.acceptedTmdbId !== parsed.data.tmdbId &&
        !item.candidates.some(
          (candidate) => candidate.candidate.id === parsed.data.tmdbId,
        )
      ) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error:
              'The TMDB match must be the saved identity or one of this item’s candidates.',
          }),
        );
      }

      const activity = options.inboxEvents?.beginActivity(
        'saving',
        item.videoPath,
      );
      try {
        const writer = options.metadataWriter;
        const videoPath = item.videoPath;
        const edit = () =>
          writer.edit(
            {
              tmdbId: parsed.data.tmdbId,
              videoPath,
              metadata: parsed.data.metadata,
              lockedFields: parsed.data.lockedFields,
            },
            parsed.data.approved,
          );
        const result = options.inboxEvents
          ? await options.inboxEvents.withLibraryLock(edit)
          : await edit();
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
        .filter((entry) =>
          entry.videoPaths.some((path) => !parseEpisodeFilename(path)),
        )
        .map(async (entry) => {
          const videoPaths = entry.videoPaths.filter(
            (path) => !parseEpisodeFilename(path),
          );
          const sourcePath =
            videoPaths.length === 1
              ? (videoPaths[0] ?? entry.folderPath)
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
            videoPaths,
          );
          const missingFiles =
            videoPaths.length === 1
              ? missingMovieFiles(entry.companions, videoPaths[0]!)
              : [];
          return {
            folderPath: entry.folderPath,
            videoPaths,
            companions: entry.companions,
            organized:
              entry.folderPath.indexOf('/') === -1 &&
              entry.videoPaths.length === 1 &&
              videoPaths.length === 1,
            missingFiles,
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
        .filter((entry) => !parseEpisodeFilename(entry.sourcePath))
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

    const series = await listLibrarySeries(
      options.libraryRoot,
      options.database,
      scan,
    );
    return ApiLibraryResponseSchema.parse({
      folders,
      looseFiles,
      series,
      movieDeletionEnabled: options.movieDeletionEnabled === true,
    });
  });

  server.post<{ Body: unknown }>(
    '/api/library/companions/delete',
    async (request, reply) => {
      const { libraryRoot, operationExecutor } = options;
      if (!libraryRoot || !operationExecutor) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Reversible library file removal is not configured.',
          }),
        );
      }
      const parsed = ApiLibraryCompanionDeleteRequestSchema.safeParse(
        request.body,
      );
      if (!parsed.success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error:
              'A video, associated files, and explicit approval are required.',
          }),
        );
      }

      const removeCompanions = async () => {
        const scan = await scanLibrary(libraryRoot);
        const entry = scan.entries.find((candidate) =>
          candidate.kind === 'loose_file'
            ? candidate.sourcePath === parsed.data.videoPath
            : candidate.videoPaths.includes(parsed.data.videoPath),
        );
        if (!entry) {
          return reply.code(404).send(
            ApiErrorResponseSchema.parse({
              error: 'The video is no longer present in the library.',
            }),
          );
        }
        const available = new Set([
          parsed.data.videoPath,
          ...linkedCompanionsForVideo(entry.companions, parsed.data.videoPath),
          ...entry.companions.filter((path) =>
            /(?:^|\/)(?:poster|fanart)\.(?:jpe?g|png|webp)$/i.test(path),
          ),
        ]);
        const requested = parsed.data.filePaths;
        if (
          new Set(requested).size !== requested.length ||
          requested.some((path) => !available.has(path))
        ) {
          return reply.code(409).send(
            ApiErrorResponseSchema.parse({
              error:
                'One or more associated files changed. Refresh the library and try again.',
            }),
          );
        }

        const trashRoot = '.reelkeeper-trash';
        const trashId = randomUUID();
        const operations: MovieMovePlan['operations'] = [];
        if (!scan.existingPaths.includes(trashRoot)) {
          operations.push({ type: 'mkdir', to: trashRoot });
        }
        for (const [index, path] of requested.entries()) {
          operations.push({
            type: 'move',
            from: path,
            to: `${trashRoot}/${trashId}-${index}`,
          });
        }
        const result = await operationExecutor.executePlan(
          {
            status: 'ready',
            reviewReason: null,
            requiresApproval: true,
            operations,
          },
          parsed.data.approved,
        );
        return ApiLibraryCompanionDeleteResponseSchema.parse({
          batchId: result.batchId,
          deletedPaths: requested,
        });
      };

      return options.inboxEvents
        ? options.inboxEvents.withLibraryLock(removeCompanions)
        : removeCompanions();
    },
  );

  server.post<{ Body: unknown }>(
    '/api/library/movie/delete',
    async (request, reply) => {
      if (!options.movieDeletionEnabled) {
        return reply.code(403).send(
          ApiErrorResponseSchema.parse({
            error: 'Whole-movie deletion is disabled on this server.',
          }),
        );
      }
      const { libraryRoot, operationExecutor } = options;
      if (!libraryRoot || !operationExecutor) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Reversible library file removal is not configured.',
          }),
        );
      }
      const parsed = ApiLibraryMovieDeleteRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'A movie video and explicit approval are required.',
          }),
        );
      }

      const removeMovie = async () => {
        if (parseEpisodeFilename(parsed.data.videoPath)) {
          return reply.code(400).send(
            ApiErrorResponseSchema.parse({
              error: 'Use the episode file actions to remove a TV episode.',
            }),
          );
        }
        const scan = await scanLibrary(libraryRoot);
        const entry = scan.entries.find((candidate) =>
          candidate.kind === 'loose_file'
            ? candidate.sourcePath === parsed.data.videoPath
            : candidate.videoPaths.includes(parsed.data.videoPath),
        );
        if (
          !entry ||
          (entry.kind === 'existing_folder' &&
            !entry.videoPaths.some((path) => !parseEpisodeFilename(path)))
        ) {
          return reply.code(404).send(
            ApiErrorResponseSchema.parse({
              error: 'The movie is no longer present in the library.',
            }),
          );
        }

        const trashRoot = '.reelkeeper-trash';
        const trashId = randomUUID();
        const operations: MovieMovePlan['operations'] = [];
        if (!scan.existingPaths.includes(trashRoot)) {
          operations.push({ type: 'mkdir', to: trashRoot });
        }
        if (entry.kind === 'existing_folder') {
          operations.push({
            type: 'move',
            from: entry.folderPath,
            to: `${trashRoot}/${trashId}`,
          });
        } else {
          for (const [index, path] of [
            entry.sourcePath,
            ...entry.companions,
          ].entries()) {
            operations.push({
              type: 'move',
              from: path,
              to: `${trashRoot}/${trashId}-${index}`,
            });
          }
        }
        const result = await operationExecutor.executePlan(
          {
            status: 'ready',
            reviewReason: null,
            requiresApproval: true,
            operations,
          },
          parsed.data.approved,
        );
        return ApiLibraryCompanionDeleteResponseSchema.parse({
          batchId: result.batchId,
          deletedPaths:
            entry.kind === 'existing_folder'
              ? [entry.folderPath]
              : [entry.sourcePath, ...entry.companions],
        });
      };

      return options.inboxEvents
        ? options.inboxEvents.withLibraryLock(removeMovie)
        : removeMovie();
    },
  );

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
          folderPath
            .split('/')
            .some(
              (part) =>
                !part || part === '.' || part === '..' || /[\\:]/.test(part),
            )) ||
        /[\\/]/.test(name) ||
        !/^(?:poster|.+-poster)\.(?:jpe?g|png|webp)$/i.test(name)
      ) {
        return reply
          .code(404)
          .send(ApiErrorResponseSchema.parse({ error: 'Artwork not found.' }));
      }
      const root = await realpath(options.libraryRoot);
      const absolute = await resolveSafeLibraryPath(
        root,
        folderPath === '.' ? name : `${folderPath}/${name}`,
      );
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

  server.post('/api/inbox/retry', async (_request, reply) => {
    if (!options.database) {
      return reply.code(503).send(
        ApiErrorResponseSchema.parse({
          error: 'Retry is not configured.',
        }),
      );
    }
    const now = new Date().toISOString();
    const result = options.database
      .prepare(
        `UPDATE inbox_items
         SET status = 'queued', error_message = NULL, updated_at = ?
         WHERE status = 'error' AND video_path IS NOT NULL`,
      )
      .run(now);
    options.database
      .prepare(
        `INSERT INTO recognition_jobs (
           inbox_id, attempt_count, next_attempt_at, last_error, updated_at
         )
         SELECT id, 0, NULL, NULL, ?
         FROM inbox_items
         WHERE status = 'queued'
         ON CONFLICT(inbox_id) DO UPDATE SET
           attempt_count = recognition_jobs.attempt_count + 1,
           next_attempt_at = NULL,
           last_error = NULL,
           updated_at = excluded.updated_at`,
      )
      .run(now);
    return reply.send({ retried: result.changes });
  });

  server.post<{ Params: { id: string }; Body: unknown }>(
    '/api/inbox/:id/override',
    async (request, reply) => {
      if (!options.database) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Overrides are not configured.',
          }),
        );
      }
      const body =
        request.body && typeof request.body === 'object'
          ? (request.body as Record<string, unknown>)
          : {};
      const tmdbId =
        typeof body.tmdbId === 'number' && Number.isInteger(body.tmdbId)
          ? body.tmdbId
          : 0;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (tmdbId <= 0 || !title) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'tmdbId and title are required for a manual match.',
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
      const sourceKey =
        item.mediaType === 'episode'
          ? ((item.videoPath ?? item.sourcePath)
              .replaceAll('\\', '/')
              .split('/')
              .slice(0, -1)
              .filter((segment) => !/^season[\s._-]*\d+$/i.test(segment))
              .at(-1) ?? item.sourcePath)
          : item.sourcePath;
      const now = new Date().toISOString();
      options.database
        .prepare(
          `INSERT INTO media_overrides (
             media_type, source_key, tmdb_id, title, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(media_type, source_key) DO UPDATE SET
             tmdb_id = excluded.tmdb_id,
             title = excluded.title,
             updated_at = excluded.updated_at`,
        )
        .run(item.mediaType, sourceKey, tmdbId, title, now, now);
      const candidate = {
        candidate: {
          id: tmdbId,
          title,
          originalTitle: title,
          year: item.parsedYear,
          overview: '',
          posterPath: null,
          backdropPath: null,
        },
        titleScore: 100,
        score: 100,
        yearMatch: 'exact',
      };
      options.database
        .prepare(
          `UPDATE inbox_items
           SET candidates = ?, status = 'candidates_found',
               parsed_title = ?, review_reason = NULL,
               error_message = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify([candidate]), title, now, item.id);
      const updated = getInboxItem(options.database, item.id);
      if (!updated) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item disappeared.' }),
          );
      }
      options.inboxEvents?.publish(updated);
      return ApiInboxItemSchema.parse(toApiInboxItem(updated));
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

      try {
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
      } catch (error) {
        if (error instanceof EpisodeReviewError) {
          return reply
            .code(409)
            .send(ApiErrorResponseSchema.parse({ error: error.message }));
        }
        throw error;
      }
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

      const undo = options.operationExecutor.undoBatch.bind(
        options.operationExecutor,
        batch.id,
      );
      const result = options.inboxEvents
        ? await options.inboxEvents.withLibraryLock(undo)
        : await undo();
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
    eventStreams.add(response);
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
      eventStreams.delete(response);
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
    mediaType: item.mediaType ?? 'movie',
    season: item.season ?? null,
    episode: item.episode ?? null,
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

function missingMovieFiles(
  companions: string[],
  videoPath: string,
): Array<'NFO' | 'Poster' | 'Fanart'> {
  const videoName = basename(videoPath);
  const stem = videoName.slice(0, videoName.length - extname(videoName).length);
  const filenames = new Set(
    companions.map((path) => basename(path).toLocaleLowerCase('en-US')),
  );
  const artworkExtensions = ['jpg', 'jpeg', 'png', 'webp'];
  const hasArtwork = (names: string[]) =>
    names.some((name) =>
      artworkExtensions.some((extension) =>
        filenames.has(`${name.toLocaleLowerCase('en-US')}.${extension}`),
      ),
    );
  const missing: Array<'NFO' | 'Poster' | 'Fanart'> = [];

  if (!filenames.has(`${stem}.nfo`.toLocaleLowerCase('en-US'))) {
    missing.push('NFO');
  }
  if (!hasArtwork(['poster', `${stem}-poster`])) {
    missing.push('Poster');
  }
  if (!hasArtwork(['fanart', `${stem}-fanart`])) {
    missing.push('Fanart');
  }
  return missing;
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
  ...args: Parameters<typeof acceptInboxCandidateUnlocked>
) {
  const [options, item, request] = args;
  const accept = async () => {
    const current = getInboxItem(options.database, item.id);
    if (!current?.videoPath || current.status === 'missing')
      throw new Error('The video is no longer available for acceptance.');
    if (parseEpisodeFilename(current.videoPath)) {
      const info = await lstat(
        await resolveSafeLibraryPath(options.libraryRoot, current.videoPath),
      );
      const signature = JSON.stringify([
        { path: current.videoPath, size: info.size, mtimeMs: info.mtimeMs },
      ]);
      if (signature !== current.fileSignature)
        throw new EpisodeReviewError(
          'The episode changed; wait for it to stabilize before acceptance.',
        );
    }
    return acceptInboxCandidateUnlocked(options, current, request);
  };
  return options.inboxEvents
    ? options.inboxEvents.withLibraryLock(accept)
    : accept();
}

async function acceptInboxCandidateUnlocked(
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
    if (parseEpisodeFilename(item.videoPath)) {
      if (
        !options.metadataWriter.refreshEpisode ||
        !options.operationExecutor
      ) {
        throw new Error('TV episode acceptance is not configured.');
      }
      const result = await options.metadataWriter.refreshEpisode(
        {
          tmdbId: request.tmdbId,
          videoPath: item.videoPath,
          replaceArtwork: request.replaceArtwork,
        },
        request.approved,
        request.organize ?? true,
        () => activity?.update('organizing'),
      );
      try {
        if (result.moved) {
          const info = await lstat(
            resolve(options.libraryRoot, result.videoPath),
          );
          recordInboxMove(
            options.database,
            item,
            result.batch.batchId,
            result.videoPath,
            JSON.stringify([
              {
                path: result.videoPath,
                size: info.size,
                mtimeMs: info.mtimeMs,
              },
            ]),
          );
        }
        return ApiMovieMetadataRefreshResponseSchema.parse({
          batchId: result.batch.batchId,
          current: await options.metadataWriter.read(result.videoPath),
          moveBatchId: null,
          moveStatus: result.moved ? 'moved' : 'no_op',
        });
      } catch (error) {
        try {
          await options.operationExecutor.undoBatch(result.batch.batchId);
        } catch (undoError) {
          throw new AggregateError(
            [error, undoError],
            'Episode acceptance and rollback failed.',
            { cause: undoError },
          );
        }
        throw error;
      }
    }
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

function recordInboxMove(
  database: SqliteDatabase,
  item: InboxItem,
  batchId: string,
  videoPath: string,
  signature: string,
): void {
  database.transaction(() => {
    database
      .prepare(
        `INSERT INTO inbox_move_history
       (batch_id, inbox_id, previous_source_path, previous_video_path,
        previous_file_signature, previous_status, previous_stable_intervals)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        batchId,
        item.id,
        item.sourcePath,
        item.videoPath,
        item.fileSignature,
        item.status,
        item.stableIntervals,
      );
    database
      .prepare(
        `UPDATE inbox_items SET source_path = ?, video_path = ?, file_signature = ?,
       stable_intervals = 3, status = 'candidates_found', updated_at = ?, last_seen_at = ?
       WHERE id = ?`,
      )
      .run(
        videoPath,
        videoPath,
        signature,
        new Date().toISOString(),
        new Date().toISOString(),
        item.id,
      );
  })();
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
    plan = planMove({
      kind: 'loose_file',
      sourcePath: entry.sourcePath,
      companions: entry.companions,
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
  if (!item.videoPath)
    throw new Error('Missing source video for organization.');
  const targetVideoPath = `${folderName}/${formatMovieVideoName(folderName, item.videoPath)}`;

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
