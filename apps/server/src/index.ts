/**
 * Fastify application factory for one library. Registers the inbox, library,
 * metadata, artwork and delete routes plus the server, history and video route
 * modules. Every dependency is optional and injected; a missing one yields 503.
 * Writes require explicit approval in the request and run under the library lock.
 */
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, extname, relative, sep, isAbsolute } from 'node:path';
import {
  ApiErrorResponseSchema,
  ApiInboxItemSchema,
  ApiInboxListResponseSchema,
  ApiLibraryCompanionDeleteRequestSchema,
  ApiLibraryCompanionDeleteResponseSchema,
  ApiLibraryMovieDeleteRequestSchema,
  ApiLibraryResponseSchema,
  ApiMovieMetadataEditRequestSchema,
  ApiMovieMetadataEditResponseSchema,
  ApiMovieMetadataRefreshRequestSchema,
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
import type { LibraryWatcher } from './filesystem/library-watcher.js';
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
import { parseEpisodeFilename } from '@reelkeeper/core';
import type { MovieMovePlan } from '@reelkeeper/core';
import { type ServerSettings } from './settings.js';
import { registerServerRoutes } from './server-routes.js';
import { registerHistoryRoutes } from './history-routes.js';
import { registerVideoRoutes } from './video-routes.js';
import { registerUploadRoutes } from './upload-routes.js';
import {
  acceptInboxCandidate,
  MoviePlacementReviewError,
} from './inbox-acceptance.js';
import {
  escapeRegExp,
  missingMovieFiles,
  readLibraryMetadata,
  readLooseLibraryMetadata,
  toApiInboxItem,
} from './library-view.js';

// Only these image types, up to 15 MiB, can be previewed through /api/library/media.
const PREVIEW_IMAGE_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};
const PREVIEW_IMAGE_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Dependencies used by the API and its server lifecycle.
 */
export interface ServerOptions {
  /** Enables the approval-gated whole-movie removal endpoint. */
  movieDeletionEnabled?: boolean;
  /** Enables request logging; disabled by default so tests stay quiet. */
  logger?: boolean;
  /** Requires HTTP Basic authentication for every endpoint but health. */
  accessPassword?: string;
  /** Gracefully stops this process; the supervisor starts its replacement. */
  restart?: () => Promise<void>;
  /** Clears local application state, then gracefully restarts the process. */
  resetDatabase?: () => Promise<void>;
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
  const server = Fastify({ logger: options.logger ?? false });
  registerServerRoutes(server, options);
  registerVideoRoutes(server, options);
  registerUploadRoutes(server, options);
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

  // Library listing: movie folders and loose videos (episode-named files are
  // excluded) plus series built from the same scan.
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
        // Only the video, its linked companions and folder artwork may be requested;
        // anything else means the library changed since the client listed it.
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

        // Delete means a reversible move into the in-library trash, recorded as an
        // undoable operation batch; nothing is unlinked.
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
      // Opt-in via configuration; the whole movie folder (or loose video and companions) goes to the trash.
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
      // Defense in depth: strict name/path allow-list above, symlink-safe resolution,
      // a containment check, and a regular-file check before reading.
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

  server.get<{ Querystring: { path?: string } }>(
    '/api/library/media',
    async (request, reply) => {
      if (!options.libraryRoot) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Library media is not configured.',
          }),
        );
      }
      const path = request.query.path;
      const contentType = path
        ? PREVIEW_IMAGE_TYPES[extname(path).toLowerCase()]
        : undefined;
      if (!path || !contentType) {
        return reply
          .code(404)
          .send(ApiErrorResponseSchema.parse({ error: 'Media not found.' }));
      }
      try {
        const absolute = await resolveSafeLibraryPath(
          options.libraryRoot,
          path,
        );
        const info = await lstat(absolute);
        if (
          info.isSymbolicLink() ||
          !info.isFile() ||
          info.size > PREVIEW_IMAGE_MAX_BYTES
        ) {
          throw new Error('Not a previewable file.');
        }
        return reply
          .type(contentType)
          .header('Cache-Control', 'private, max-age=300')
          .send(await readFile(absolute));
      } catch {
        return reply
          .code(404)
          .send(ApiErrorResponseSchema.parse({ error: 'Media not found.' }));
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
    // Re-queues failed items and bumps their recognition job so the watcher picks
    // them up again (status transition: error -> queued).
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
      // Manual matches are remembered by source: the series folder for episodes,
      // the source path for movies, so later items from the same source reuse it.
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
      // A manual match is stored as a single perfect candidate (score 100).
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
        if (
          error instanceof EpisodeReviewError ||
          error instanceof MoviePlacementReviewError
        ) {
          return reply.code(409).send(
            ApiErrorResponseSchema.parse({
              error: error.message,
              code: error.code,
            }),
          );
        }
        throw error;
      }
    },
  );

  // Open SSE streams are ended before close so shutdown does not hang on them.
  const eventStreams = registerHistoryRoutes(server, options);
  server.addHook('preClose', async () => {
    for (const stream of eventStreams) stream.end();
    eventStreams.clear();
  });

  // The watcher's lifecycle follows the HTTP server's.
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

// Re-exported for server.ts and tests.
export { acceptInboxCandidate, MoviePlacementReviewError };
