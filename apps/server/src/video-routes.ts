import type { FastifyInstance } from 'fastify';
import { basename, dirname } from 'node:path';
import { planEpisodeMove, parseEpisodeFilename } from '@reelkeeper/core';
import {
  ApiErrorResponseSchema,
  ApiReplacementPreviewSchema,
  ApiVideoFileInfoSchema,
} from '@reelkeeper/shared';
import type {
  ApiReplacementPreview,
  ApiReplacementSide,
} from '@reelkeeper/shared';
import type { SqliteDatabase } from './db/connection.js';
import { episodeDestinationFiles } from './filesystem/episode-destination.js';
import { resolveSafeLibraryPath } from './filesystem/library-paths.js';
import { scanLibrary } from './filesystem/library-scanner.js';
import { getInboxItem } from './filesystem/library-watcher.js';
import type { InboxItem } from './filesystem/library-watcher.js';
import { probeVideoFile } from './filesystem/video-probe.js';
import { planInboxMovie } from './inbox-acceptance.js';
import { readVideoNfoSummary } from './library-view.js';

/** Dependencies of the video-detail routes. */
export interface VideoRouteOptions {
  database?: SqliteDatabase;
  libraryRoot?: string;
}

class ReplacementPreviewError extends Error {
  override name = 'ReplacementPreviewError';
}

const POSTER = /^(?:poster|.+-poster)\.(?:jpe?g|png|webp)$/i;

const artworkUrl = (path: string): string => {
  const folder = dirname(path).replaceAll('\\', '/');
  return `/api/library/artwork?folderPath=${encodeURIComponent(folder)}&name=${encodeURIComponent(basename(path))}`;
};

const isNotFound = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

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
}
