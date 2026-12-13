/**
 * Routes for comparing videos: technical file info, the existing-versus-incoming
 * replacement preview, and resolving a movie folder that holds two videos
 * (keep one, or split into two folders). Previews are read-only; resolving
 * runs through OperationExecutor under the library lock and needs approval.
 */
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { basename, dirname } from 'node:path';
import {
  planEpisodeMove,
  parseEpisodeFilename,
  type MovieMovePlan,
} from '@reelkeeper/core';
import {
  ApiErrorResponseSchema,
  ApiReplacementPreviewSchema,
  ApiVideoFileInfoSchema,
  ApiVideoSelectionPreviewSchema,
  ApiVideoSelectionRequestSchema,
  ApiVideoSelectionResponseSchema,
} from '@reelkeeper/shared';
import type {
  ApiReplacementPreview,
  ApiReplacementSide,
  ApiVideoSelectionAction,
} from '@reelkeeper/shared';
import type { SqliteDatabase } from './db/connection.js';
import { episodeDestinationFiles } from './filesystem/episode-destination.js';
import { resolveSafeLibraryPath } from './filesystem/library-paths.js';
import {
  linkedCompanionsForVideo,
  scanLibrary,
} from './filesystem/library-scanner.js';
import { getInboxItem } from './filesystem/library-watcher.js';
import type { InboxItem } from './filesystem/library-watcher.js';
import type { OperationExecutor } from './filesystem/operation-executor.js';
import { probeVideoFile } from './filesystem/video-probe.js';
import type { InboxEventBus } from './inbox-events.js';
import { planInboxMovie } from './inbox-acceptance.js';
import { readVideoNfoSummary } from './library-view.js';

/** Dependencies of the video-detail routes. */
export interface VideoRouteOptions {
  database?: SqliteDatabase;
  libraryRoot?: string;
  inboxEvents?: InboxEventBus;
  operationExecutor?: Pick<OperationExecutor, 'executePlan'>;
}

/** Expected, user-facing failure of a replacement preview (answered with 409). */
class ReplacementPreviewError extends Error {
  override name = 'ReplacementPreviewError';
}

/** Expected, user-facing failure of a video selection (answered with 409). */
class VideoSelectionError extends Error {
  override name = 'VideoSelectionError';
}

/** A movie folder with exactly two movie videos and the files each one owns. */
interface SelectionFolder {
  folderPath: string;
  existingPaths: string[];
  /** The two movie videos in folder order, each with the files it owns. */
  left: { videoPath: string; linkedFiles: string[] };
  right: { videoPath: string; linkedFiles: string[] };
}

/** File name without directory and extension. */
const fileStem = (path: string): string => {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
};

/** Companions linked to `video`, excluding those owned by a longer-named `other`. */
const ownedFiles = (
  companions: string[],
  video: string,
  other: string,
): string[] => {
  const otherFiles = new Set(linkedCompanionsForVideo(companions, other));
  const longer = fileStem(other).length > fileStem(video).length;
  return [
    video,
    ...linkedCompanionsForVideo(companions, video).filter(
      (path) => !(longer && otherFiles.has(path)),
    ),
  ];
};

/**
 * Locates the folder behind an inbox item that tracks a whole folder (no single
 * video) and verifies against a fresh scan that it still holds exactly two movie videos.
 */
async function findSelectionFolder(
  libraryRoot: string,
  item: InboxItem,
): Promise<SelectionFolder> {
  if (item.mediaType === 'episode' || item.videoPath !== null) {
    throw new VideoSelectionError(
      'This inbox item is not a folder with multiple videos.',
    );
  }
  const scan = await scanLibrary(libraryRoot);
  const entry = scan.entries.find(
    (candidate) =>
      candidate.kind === 'existing_folder' &&
      candidate.folderPath === item.sourcePath,
  );
  const videos =
    entry?.kind === 'existing_folder'
      ? entry.videoPaths.filter((path) => !parseEpisodeFilename(path))
      : [];
  const [first, second] = videos;
  if (entry?.kind !== 'existing_folder' || !first || !second) {
    throw new VideoSelectionError(
      'The folder no longer contains multiple videos; refresh and try again.',
    );
  }
  if (videos.length > 2) {
    throw new VideoSelectionError(
      'The selection supports folders with exactly two videos.',
    );
  }
  return {
    folderPath: entry.folderPath,
    existingPaths: scan.existingPaths,
    left: {
      videoPath: first,
      linkedFiles: ownedFiles(entry.companions, first, second),
    },
    right: {
      videoPath: second,
      linkedFiles: ownedFiles(entry.companions, second, first),
    },
  };
}

/** Describes one video for comparison from its NFO summary, poster and probed file info. */
async function describeSelectionSide(
  libraryRoot: string,
  side: SelectionFolder['left'],
): Promise<ApiReplacementSide> {
  // A malformed NFO must not prevent comparing the video files themselves.
  const nfo = await readVideoNfoSummary(libraryRoot, side.videoPath).catch(
    () => null,
  );
  const poster = side.linkedFiles.find((path) =>
    /^.+-poster\.(?:jpe?g|png|webp)$/i.test(basename(path)),
  );
  return {
    videoPath: side.videoPath,
    title: nfo?.title || null,
    year: nfo?.year ?? null,
    plot: nfo?.plot || null,
    posterUrl: poster ? artworkUrl(poster) : null,
    linkedFiles: side.linkedFiles,
    file: await describeVideo(libraryRoot, side.videoPath),
  };
}

// Same in-library trash used elsewhere; nothing is deleted outright.
const TRASH_ROOT = '.reelkeeper-trash';

/**
 * Plans the chosen resolution. keep_left/keep_right move the other video's files to
 * the trash; split moves the right video's files into a new folder named after it
 * (numbered suffix if taken).
 */
function planSelection(
  folder: SelectionFolder,
  action: ApiVideoSelectionAction,
): { plan: MovieMovePlan; newFolderPath: string | null } {
  const operations: MovieMovePlan['operations'] = [];
  const moveTarget = action === 'keep_left' ? folder.right : folder.left;
  if (action === 'split') {
    const parent = dirname(folder.folderPath).replaceAll('\\', '/');
    const base =
      parent === '.'
        ? fileStem(folder.right.videoPath)
        : `${parent}/${fileStem(folder.right.videoPath)}`;
    const occupied = new Set(
      folder.existingPaths.map((path) => path.toLowerCase()),
    );
    let newFolderPath = base;
    for (let suffix = 2; occupied.has(newFolderPath.toLowerCase()); suffix++) {
      newFolderPath = `${base} (${suffix})`;
    }
    operations.push({ type: 'mkdir', to: newFolderPath });
    for (const path of folder.right.linkedFiles) {
      operations.push({
        type: 'move',
        from: path,
        to: `${newFolderPath}/${basename(path)}`,
      });
    }
    return {
      plan: {
        status: 'ready',
        reviewReason: null,
        requiresApproval: true,
        operations,
      },
      newFolderPath,
    };
  }

  const trashId = randomUUID();
  if (!folder.existingPaths.includes(TRASH_ROOT)) {
    operations.push({ type: 'mkdir', to: TRASH_ROOT });
  }
  for (const [index, path] of moveTarget.linkedFiles.entries()) {
    operations.push({
      type: 'move',
      from: path,
      to: `${TRASH_ROOT}/${trashId}-${index}`,
    });
  }
  return {
    plan: {
      status: 'ready',
      reviewReason: null,
      requiresApproval: true,
      operations,
    },
    newFolderPath: null,
  };
}

/** Poster file names: poster.ext or <stem>-poster.ext. */
const POSTER = /^(?:poster|.+-poster)\.(?:jpe?g|png|webp)$/i;

/** Builds the artwork endpoint URL for a library path. */
const artworkUrl = (path: string): string => {
  const folder = dirname(path).replaceAll('\\', '/');
  return `/api/library/artwork?folderPath=${encodeURIComponent(folder)}&name=${encodeURIComponent(basename(path))}`;
};

/** True for ENOENT errors, treated as a file that changed or vanished. */
const isNotFound = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** Probes a library video via the symlink-safe resolver and validates the result. */
async function describeVideo(
  libraryRoot: string,
  videoPath: string,
): Promise<ApiReplacementSide['file']> {
  return ApiVideoFileInfoSchema.parse(
    await probeVideoFile(
      await resolveSafeLibraryPath(libraryRoot, videoPath),
      videoPath,
    ),
  );
}

/**
 * Builds the comparison of the copy that occupies the destination of the chosen TMDB
 * candidate and the incoming file. Fails unless the destination really is occupied by
 * another copy; for movies the collision is detected by the placement planner.
 */
async function buildReplacementPreview(
  libraryRoot: string,
  item: InboxItem,
  tmdbId: number,
): Promise<ApiReplacementPreview> {
  const videoPath = item.videoPath;
  const candidate = item.candidates.find(
    (entry) => entry.candidate.id === tmdbId,
  )?.candidate;
  if (!videoPath || !candidate) {
    throw new ReplacementPreviewError(
      'The TMDB match must be one of this item’s candidates.',
    );
  }
  const isEpisode = item.mediaType === 'episode';
  const scan = await scanLibrary(libraryRoot);
  const incomingPoster = candidate.posterPath
    ? `https://image.tmdb.org/t/p/w342${candidate.posterPath}`
    : null;
  const incoming: ApiReplacementSide = {
    videoPath,
    title: candidate.title,
    year: candidate.year ?? null,
    plot: isEpisode ? null : (candidate.overview ?? null),
    posterUrl: incomingPoster,
    linkedFiles: [videoPath],
    file: await describeVideo(libraryRoot, videoPath),
  };

  if (isEpisode) {
    const episode = parseEpisodeFilename(videoPath);
    if (!episode || episode.multipleEpisodes) {
      throw new ReplacementPreviewError(
        'A single S01E01 or 1x01 episode is required.',
      );
    }
    const placement = planEpisodeMove({
      sourcePath: videoPath,
      companions: [],
      existingPaths: scan.existingPaths,
      title: candidate.title,
      year: candidate.year ?? null,
      season: episode.season,
      episode: episode.episode,
    });
    const { videoPaths, files } = episodeDestinationFiles(
      scan,
      placement.videoPath,
    );
    const existingVideo = videoPaths[0];
    if (!existingVideo || files.includes(videoPath)) {
      throw new ReplacementPreviewError(
        'The destination is not occupied by another episode copy.',
      );
    }
    const poster = scan.existingPaths.find(
      (path) =>
        dirname(path).replaceAll('\\', '/').toLowerCase() ===
          placement.seriesFolder.toLowerCase() &&
        /^poster\.(?:jpe?g|png|webp)$/i.test(basename(path)),
    );
    return ApiReplacementPreviewSchema.parse({
      mediaType: 'episode',
      incoming,
      existing: {
        videoPath: existingVideo,
        title: candidate.title,
        year: candidate.year ?? null,
        plot: null,
        posterUrl: poster ? artworkUrl(poster) : null,
        linkedFiles: files,
        file: await describeVideo(libraryRoot, existingVideo),
      },
    });
  }

  const { plan, folderName } = await planInboxMovie(libraryRoot, item, tmdbId);
  const entry =
    plan.reviewReason === 'destination_exists' && folderName
      ? scan.entries.find(
          (candidateEntry) =>
            candidateEntry.kind === 'existing_folder' &&
            candidateEntry.folderPath.toLowerCase() ===
              folderName.toLowerCase(),
        )
      : undefined;
  const existingVideo =
    entry?.kind === 'existing_folder' ? entry.videoPaths[0] : undefined;
  if (!entry || entry.kind !== 'existing_folder' || !existingVideo) {
    throw new ReplacementPreviewError(
      'The destination is not occupied by another movie folder.',
    );
  }
  // A malformed NFO must not prevent comparing the video files themselves.
  const nfo = await readVideoNfoSummary(libraryRoot, existingVideo).catch(
    () => null,
  );
  const poster = entry.companions.find((path) => POSTER.test(basename(path)));
  return ApiReplacementPreviewSchema.parse({
    mediaType: 'movie',
    incoming,
    existing: {
      videoPath: existingVideo,
      title: nfo?.title || null,
      year: nfo?.year ?? null,
      plot: nfo?.plot || null,
      posterUrl: poster ? artworkUrl(poster) : null,
      linkedFiles: [...entry.videoPaths, ...entry.companions],
      file: await describeVideo(libraryRoot, existingVideo),
    },
  });
}

/** Registers read-only technical video details and replacement comparison. */
export function registerVideoRoutes(
  server: FastifyInstance,
  options: VideoRouteOptions,
): void {
  server.get<{ Querystring: { videoPath?: string } }>(
    '/api/library/video-info',
    async (request, reply) => {
      const { libraryRoot } = options;
      if (!libraryRoot) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Library scan is not configured.',
          }),
        );
      }
      const videoPath = request.query.videoPath;
      if (!videoPath) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'A video path is required.',
          }),
        );
      }
      try {
        return ApiVideoFileInfoSchema.parse(
          await probeVideoFile(
            await resolveSafeLibraryPath(libraryRoot, videoPath),
            videoPath,
          ),
        );
      } catch (error) {
        if (isNotFound(error)) {
          return reply.code(404).send(
            ApiErrorResponseSchema.parse({
              error: 'The video is no longer present in the library.',
            }),
          );
        }
        if (
          error instanceof Error &&
          /^(?:Invalid relative|Unsafe library|Not a regular)/.test(
            error.message,
          )
        ) {
          return reply
            .code(400)
            .send(ApiErrorResponseSchema.parse({ error: error.message }));
        }
        throw error;
      }
    },
  );

  server.get<{ Params: { id: string }; Querystring: { tmdbId?: string } }>(
    '/api/inbox/:id/replacement',
    async (request, reply) => {
      const { database, libraryRoot } = options;
      if (!database || !libraryRoot) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Replacement comparison is not configured.',
          }),
        );
      }
      const tmdbId = Number.parseInt(request.query.tmdbId ?? '', 10);
      if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
        return reply
          .code(400)
          .send(
            ApiErrorResponseSchema.parse({ error: 'A TMDB id is required.' }),
          );
      }
      const item = getInboxItem(database, request.params.id);
      if (!item?.videoPath) {
        return reply.code(404).send(
          ApiErrorResponseSchema.parse({
            error: 'Inbox item or video not found.',
          }),
        );
      }
      try {
        return await buildReplacementPreview(libraryRoot, item, tmdbId);
      } catch (error) {
        if (error instanceof ReplacementPreviewError || isNotFound(error)) {
          return reply.code(409).send(
            ApiErrorResponseSchema.parse({
              error:
                error instanceof Error && !isNotFound(error)
                  ? error.message
                  : 'A video changed while comparing; refresh and try again.',
            }),
          );
        }
        throw error;
      }
    },
  );

  server.get<{ Params: { id: string } }>(
    '/api/inbox/:id/videos',
    async (request, reply) => {
      const { database, libraryRoot } = options;
      if (!database || !libraryRoot) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Video selection is not configured.',
          }),
        );
      }
      const item = getInboxItem(database, request.params.id);
      if (!item) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item not found.' }),
          );
      }
      try {
        const folder = await findSelectionFolder(libraryRoot, item);
        return ApiVideoSelectionPreviewSchema.parse({
          folderPath: folder.folderPath,
          left: await describeSelectionSide(libraryRoot, folder.left),
          right: await describeSelectionSide(libraryRoot, folder.right),
        });
      } catch (error) {
        if (error instanceof VideoSelectionError || isNotFound(error)) {
          return reply.code(409).send(
            ApiErrorResponseSchema.parse({
              error:
                error instanceof Error && !isNotFound(error)
                  ? error.message
                  : 'A video changed while comparing; refresh and try again.',
            }),
          );
        }
        throw error;
      }
    },
  );

  server.post<{ Params: { id: string }; Body: unknown }>(
    '/api/inbox/:id/videos/resolve',
    async (request, reply) => {
      const { database, libraryRoot, operationExecutor } = options;
      if (!database || !libraryRoot || !operationExecutor) {
        return reply.code(503).send(
          ApiErrorResponseSchema.parse({
            error: 'Video selection is not configured.',
          }),
        );
      }
      const parsed = ApiVideoSelectionRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send(
          ApiErrorResponseSchema.parse({
            error: 'A valid action and explicit approval are required.',
          }),
        );
      }
      const item = getInboxItem(database, request.params.id);
      if (!item) {
        return reply
          .code(404)
          .send(
            ApiErrorResponseSchema.parse({ error: 'Inbox item not found.' }),
          );
      }

      const resolveSelection = async () => {
        try {
          const folder = await findSelectionFolder(libraryRoot, item);
          const { plan, newFolderPath } = planSelection(
            folder,
            parsed.data.action,
          );
          const result = await operationExecutor.executePlan(
            plan,
            parsed.data.approved,
          );
          return ApiVideoSelectionResponseSchema.parse({
            batchId: result.batchId,
            action: parsed.data.action,
            newFolderPath,
          });
        } catch (error) {
          if (error instanceof VideoSelectionError || isNotFound(error)) {
            return reply.code(409).send(
              ApiErrorResponseSchema.parse({
                error:
                  error instanceof Error && !isNotFound(error)
                    ? error.message
                    : 'A video changed; refresh and try again.',
              }),
            );
          }
          throw error;
        }
      };

      return options.inboxEvents
        ? options.inboxEvents.withLibraryLock(resolveSelection)
        : resolveSelection();
    },
  );
}
