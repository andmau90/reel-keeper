/**
 * Writes Kodi NFO and artwork for movies and TV episodes from TMDB data. All
 * file changes go through OperationExecutor (approval-gated, backed up,
 * undoable); the accepted TMDB id and field locks are persisted in SQLite and
 * rolled back together with the files if saving that state fails.
 */
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import {
  parseEpisodeFilename,
  planEpisodeMove,
  type MovieMovePlan,
} from '@reelkeeper/core';
import { scanLibrary } from './library-scanner.js';
import { episodeDestinationFiles } from './episode-destination.js';
import { resolveSafeLibraryPath } from './library-paths.js';
import {
  KodiNfoFieldSchema,
  MovieMetadataEditValuesSchema,
} from '@reelkeeper/shared';
import type {
  MovieMetadataEditValues,
  MovieMetadataValues,
} from '@reelkeeper/shared';
import {
  applyKodiNfoEdits,
  mergeKodiNfo,
  readKodiNfo,
  type KodiNfoField,
  type KodiNfoMetadata,
} from '../kodi-nfo.js';
import type { SqliteDatabase } from '../db/connection.js';
import type { TmdbClient } from '../tmdb-client.js';
import type {
  OperationBatchResult,
  MetadataFileWrite,
} from './operation-executor.js';
import { OperationExecutor } from './operation-executor.js';

/** Raised when an episode cannot be written or placed without manual review (e.g. destination_exists). */
export class EpisodeReviewError extends Error {
  override name = 'EpisodeReviewError';

  constructor(
    message: string,
    readonly code?: 'destination_exists',
  ) {
    super(message);
  }
}

/**
 * Identifies a movie and the user-approved metadata refresh options.
 */
export interface RefreshMovieMetadataRequest {
  /** TMDB movie selected by the user. */
  tmdbId: number;
  /** Movie video path, relative to the library root. */
  videoPath: string;
  /** Fields retained from the existing NFO during refresh. */
  lockedFields?: readonly KodiNfoField[];
  /** Replaces existing canonical artwork when true and approved. */
  replaceArtwork?: boolean;
}

/**
 * Describes a user's approved NFO metadata edits.
 */
export interface EditMovieMetadataRequest {
  /** TMDB movie selected by the user. */
  tmdbId: number;
  /** Movie video path, relative to the library root. */
  videoPath: string;
  /** Explicitly edited metadata fields. */
  metadata: MovieMetadataEditValues;
  /** Fields retained from future TMDB refreshes. */
  lockedFields: readonly KodiNfoField[];
}

/**
 * Current NFO values and persisted field-lock configuration.
 */
export interface CurrentMovieMetadata {
  tmdbId: number | null;
  lockedFields: KodiNfoField[];
  metadata: MovieMetadataValues;
}

/**
 * Fetches metadata and applies an approval-gated NFO/artwork refresh.
 */
export class MovieMetadataWriter {
  private readonly database: SqliteDatabase;
  private readonly libraryRoot: string;
  private readonly tmdb: TmdbClient;
  private readonly executor: OperationExecutor;

  /**
   * Creates the metadata writer.
   *
   * @param libraryRoot Absolute movie-library root.
   * @param tmdb Authenticated TMDB client.
   * @param executor Reversible filesystem operation executor.
   */
  constructor(
    database: SqliteDatabase,
    libraryRoot: string,
    tmdb: TmdbClient,
    executor: OperationExecutor,
  ) {
    this.database = database;
    this.libraryRoot = libraryRoot;
    this.tmdb = tmdb;
    this.executor = executor;
  }

  /**
   * Creates a Kodi NFO and missing artwork, or explicitly replaces artwork.
   *
   * Existing artwork is preserved unless replaceArtwork is true. Every
   * resulting filesystem change still requires explicit approval.
   *
   * @param request Selected movie and refresh options.
   * @param approved Explicit approval for the resulting file writes.
   * @returns The reversible operation batch.
   * @throws If approval is absent, source paths are unsafe, or requests fail.
   */
  async refresh(
    request: RefreshMovieMetadataRequest,
    approved: boolean,
  ): Promise<OperationBatchResult> {
    if (!approved) {
      throw new Error('Explicit approval is required before changing files.');
    }

    const root = await realpath(this.libraryRoot);
    const rootInfo = await lstat(root);
    if (!rootInfo.isDirectory()) {
      throw new Error('The configured movie-library root is not a directory.');
    }
    const { folder, videoName } = parseVideoPath(request.videoPath);
    const folderPath = resolve(root, folder);
    const folderInfo = await lstat(folderPath);
    if (folderInfo.isSymbolicLink() || !folderInfo.isDirectory()) {
      throw new Error(`Unsafe movie folder: ${folder}`);
    }

    const videoPath = resolve(folderPath, videoName);
    const videoInfo = await lstat(videoPath);
    if (videoInfo.isSymbolicLink() || !videoInfo.isFile()) {
      throw new Error(
        `Movie video is not a regular file: ${request.videoPath}`,
      );
    }

    const details = await this.tmdb.getMovieDetails(request.tmdbId);
    const nfoName = `${videoStem(videoName)}.nfo`;
    const nfoPath = folder ? `${folder}/${nfoName}` : nfoName;
    const nfoAbsolutePath = resolve(folderPath, `${videoStem(videoName)}.nfo`);
    const existingNfo = await readOptionalTextFile(nfoAbsolutePath, nfoPath);
    const storedState = this.getStoredState(request.videoPath);
    // Locks saved earlier and locks in this request both protect fields from TMDB.
    const nfo = mergeKodiNfo(existingNfo, toKodiMetadata(details), [
      ...new Set([
        ...(storedState?.lockedFields ?? []),
        ...(request.lockedFields ?? []),
      ]),
    ]);

    const writes: Array<{
      type: 'write_nfo' | 'write_image';
      path: string;
      content: string | Uint8Array;
    }> = [{ type: 'write_nfo', path: nfoPath, content: nfo }];

    // Existing artwork is kept unless replacement was requested; replacing is
    // limited to JPEG files because TMDB images are JPEG.
    const replaceArtwork = request.replaceArtwork ?? false;
    const filenames = await readdir(folderPath);
    if (details.posterPath) {
      const posterName = await selectMovieArtwork(
        folderPath,
        folder,
        filenames,
        videoStem(videoName),
        'poster',
      );
      if (replaceArtwork && !/\.jpe?g$/i.test(posterName)) {
        throw new Error(
          `Cannot replace non-JPEG artwork with TMDB JPEG: ${posterName}`,
        );
      }
      const path = folder ? `${folder}/${posterName}` : posterName;
      if (
        replaceArtwork ||
        !(await fileExists(resolve(folderPath, posterName), path))
      ) {
        writes.push({
          type: 'write_image',
          path,
          content: await this.tmdb.downloadArtwork(details.posterPath, 'w500'),
        });
      }
    }
    if (details.backdropPath) {
      const fanartName = await selectMovieArtwork(
        folderPath,
        folder,
        filenames,
        videoStem(videoName),
        'fanart',
      );
      if (replaceArtwork && !/\.jpe?g$/i.test(fanartName)) {
        throw new Error(
          `Cannot replace non-JPEG artwork with TMDB JPEG: ${fanartName}`,
        );
      }
      const path = folder ? `${folder}/${fanartName}` : fanartName;
      if (
        replaceArtwork ||
        !(await fileExists(resolve(folderPath, fanartName), path))
      ) {
        writes.push({
          type: 'write_image',
          path,
          content: await this.tmdb.downloadArtwork(
            details.backdropPath,
            'w780',
          ),
        });
      }
    }

    const batch = await this.executor.writeFiles(writes, approved);
    const lockedFields = [
      ...new Set([
        ...(storedState?.lockedFields ?? []),
        ...(request.lockedFields ?? []),
      ]),
    ];
    try {
      this.persistState(
        batch.batchId,
        request.videoPath,
        request.tmdbId,
        lockedFields,
      );
    } catch (error) {
      try {
        await this.executor.undoBatch(batch.batchId);
      } catch (undoError) {
        throw new AggregateError(
          [error, undoError],
          'Metadata acceptance could not be saved and the write could not be undone.',
          { cause: undoError },
        );
      }
      throw new Error(
        'Metadata acceptance could not be saved; the NFO and artwork writes were undone.',
        { cause: error },
      );
    }
    return batch;
  }

  /**
   * Accepts a TMDB series for one episode: writes the episode NFO and artwork, creates
   * the series/season NFO and artwork when missing and, if organize is true, moves
   * the files to Series/Season NN in the same batch.
   * Safety: refuses multi-episode files, a destination folder owned by another series
   * or holding non-episode videos, and a file that changed while metadata was being
   * fetched. With 
eplaceDestination, an occupying copy is trashed before re-planning.
   */
  async refreshEpisode(
    request: RefreshMovieMetadataRequest,
    approved: boolean,
    organize = true,
    onOrganizing?: () => void,
    replaceDestination?: (files: string[]) => Promise<void>,
  ): Promise<{
    batch: OperationBatchResult;
    videoPath: string;
    moved: boolean;
  }> {
    if (!approved)
      throw new Error('Explicit approval is required before changing files.');
    const episode = parseEpisodeFilename(request.videoPath);
    if (!episode || episode.multipleEpisodes)
      throw new EpisodeReviewError(
        'A single S01E01 or 1x01 episode is required; multi-episode files need manual splitting.',
      );
    const source = await this.movieNfoPaths(request.videoPath);
    const videoAbsolute = await resolveSafeLibraryPath(
      this.libraryRoot,
      request.videoPath,
    );
    const before = await lstat(videoAbsolute);
    const [show, season, details] = await Promise.all([
      this.tmdb.getTvShowDetails(request.tmdbId),
      this.tmdb.getTvSeasonDetails(request.tmdbId, episode.season),
      this.tmdb.getTvEpisodeDetails(
        request.tmdbId,
        episode.season,
        episode.episode,
      ),
    ]);
    const sourceStem = request.videoPath.slice(
      0,
      -extname(request.videoPath).length,
    );
    // Re-scanned on demand because trashing a replaced copy changes the library.
    const planPlacement = async () => {
      const scan = await scanLibrary(this.libraryRoot);
      const companions = [
        ...new Set(scan.entries.flatMap((entry) => entry.companions)),
      ].filter(
        (path) =>
          path.toLowerCase().startsWith(sourceStem.toLowerCase()) &&
          /^(?:\.|-(?:thumb|poster|fanart|clearlogo)\.)/i.test(
            path.slice(sourceStem.length),
          ),
      );
      const placement = planEpisodeMove({
        sourcePath: request.videoPath,
        companions,
        existingPaths: scan.existingPaths,
        title: show.title,
        year: show.year,
        season: episode.season,
        episode: episode.episode,
      });
      return { scan, placement };
    };
    let { scan, placement } = await planPlacement();
    if (
      organize &&
      replaceDestination &&
      placement.status === 'review' &&
      placement.reviewReason === 'destination_exists'
    ) {
      const { files } = episodeDestinationFiles(scan, placement.videoPath);
      if (files.includes(request.videoPath))
        throw new EpisodeReviewError(
          'Impossibile sostituire: il video coincide con la copia di destinazione.',
        );
      await replaceDestination(files);
      ({ scan, placement } = await planPlacement());
    }
    const plan: MovieMovePlan = organize
      ? placement
      : {
          status: 'no_op',
          reviewReason: null,
          requiresApproval: false,
          operations: [],
        };
    if (plan.status === 'review')
      throw new EpisodeReviewError(
        `TV episode placement requires review: ${plan.reviewReason}.`,
        plan.reviewReason === 'destination_exists'
          ? 'destination_exists'
          : undefined,
      );
    const targetVideo = organize ? placement.videoPath : request.videoPath;
    const targetStem = targetVideo.slice(0, -extname(targetVideo).length);
    const root = await realpath(this.libraryRoot);
    const state = this.getStoredState(request.videoPath);
    const locks = [
      ...new Set([
        ...(state?.lockedFields ?? []),
        ...(request.lockedFields ?? []),
      ]),
    ];
    const existing = await readOptionalTextFile(
      source.nfoAbsolutePath,
      source.nfoPath,
    );
    const writes: MetadataFileWrite[] = [
      {
        type: 'write_nfo',
        path: `${targetStem}.nfo`,
        content: mergeKodiNfo(existing, toKodiMetadata(details), locks, {
          root: 'episodedetails',
          season: episode.season,
          episode: episode.episode,
          showTitle: show.title,
          showId: request.tmdbId,
        }),
      },
    ];
    const images = new Map<string, Uint8Array>();
    const addArtwork = async (path: string, image: string | null) => {
      const absolute = await resolveSafeLibraryPath(root, path);
      if (
        image &&
        (request.replaceArtwork || !(await fileExists(absolute, path)))
      ) {
        let content = images.get(image);
        if (!content) {
          content = await this.tmdb.downloadArtwork(image, 'w780');
          images.set(image, content);
        }
        writes.push({
          type: 'write_image',
          path,
          content,
        });
      }
    };
    // Linked source artwork will be moved before writes, so preserve it by default.
    if (
      request.replaceArtwork ||
      !(await fileExists(
        resolve(root, `${sourceStem}-thumb.jpg`),
        `${sourceStem}-thumb.jpg`,
      ))
    ) {
      await addArtwork(`${targetStem}-thumb.jpg`, details.backdropPath);
    }
    if (organize) {
      const showNfo = `${placement.seriesFolder}/tvshow.nfo`;
      const existingShow = await readOptionalTextFile(
        await resolveSafeLibraryPath(root, showNfo),
        showNfo,
      );
      if (existingShow && readKodiNfo(existingShow).tmdbId !== request.tmdbId) {
        throw new EpisodeReviewError(
          'The destination folder belongs to a different TV series.',
        );
      }
      const folderVideos = scan.entries
        .flatMap((entry) =>
          entry.kind === 'loose_file' ? [entry.sourcePath] : entry.videoPaths,
        )
        .filter((path) => path.startsWith(`${placement.seriesFolder}/`));
      if (folderVideos.some((path) => !parseEpisodeFilename(path)))
        throw new EpisodeReviewError(
          'The destination contains non-episode videos.',
        );
      if (!existingShow)
        writes.push({
          type: 'write_nfo',
          path: showNfo,
          content: mergeKodiNfo(null, toKodiMetadata(show), [], {
            root: 'tvshow',
          }),
        });
      const seasonNfo = `${placement.seasonFolder}/season.nfo`;
      if (
        !(await fileExists(
          await resolveSafeLibraryPath(root, seasonNfo),
          seasonNfo,
        ))
      ) {
        writes.push({
          type: 'write_nfo',
          path: seasonNfo,
          content: mergeKodiNfo(null, toKodiMetadata(season), [], {
            root: 'season',
            season: episode.season,
            showTitle: show.title,
          }),
        });
      }
      await addArtwork(`${placement.seriesFolder}/poster.jpg`, show.posterPath);
      await addArtwork(
        `${placement.seriesFolder}/fanart.jpg`,
        show.backdropPath,
      );
      await addArtwork(
        `${placement.seasonFolder}/poster.jpg`,
        season.posterPath,
      );
      await addArtwork(
        `${placement.seriesFolder}/season${String(episode.season).padStart(2, '0')}-poster.jpg`,
        season.posterPath,
      );
    }
    // Optimistic concurrency check: size and mtime must match the pre-fetch snapshot.
    const after = await lstat(videoAbsolute);
    if (
      after.isSymbolicLink() ||
      !after.isFile() ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs
    ) {
      throw new EpisodeReviewError(
        'The episode changed while fetching metadata; wait for it to stabilize.',
      );
    }
    if (plan.operations.length) onOrganizing?.();
    const batch = await this.executor.applyPlanWithWrites(
      plan,
      writes,
      approved,
    );
    try {
      this.persistState(
        batch.batchId,
        request.videoPath,
        request.tmdbId,
        locks,
        targetVideo,
      );
    } catch (error) {
      try {
        await this.executor.undoBatch(batch.batchId);
      } catch (undoError) {
        throw new AggregateError(
          [error, undoError],
          'Episode metadata state and rollback failed.',
          { cause: undoError },
        );
      }
      throw error;
    }
    return {
      batch,
      videoPath: targetVideo,
      moved: targetVideo !== request.videoPath,
    };
  }

  /**
   * Reads current NFO fields and persistent manual locks.
   *
   * @param videoPath Movie video path, relative to the library root.
   * @returns Editable metadata and the selected TMDB ID.
   * @throws If paths are unsafe or the existing NFO is invalid.
   */
  async read(videoPath: string): Promise<CurrentMovieMetadata> {
    const { nfoPath, nfoAbsolutePath } = await this.movieNfoPaths(videoPath);
    const xml = await readOptionalTextFile(nfoAbsolutePath, nfoPath);
    const document = readKodiNfo(xml);
    const state = this.getStoredState(videoPath);
    return {
      tmdbId: state?.tmdbId ?? document.tmdbId,
      lockedFields: state?.lockedFields ?? [],
      metadata: document.metadata,
    };
  }

  /**
   * Applies approved user edits to one movie NFO and persists its locks.
   *
   * @param request Selected TMDB movie, edited values, and field locks.
   * @param approved Explicit user approval for the NFO write.
   * @returns The reversible operation batch and updated metadata state.
   * @throws If approval is absent, paths are unsafe, or requests fail.
   */
  async edit(
    request: EditMovieMetadataRequest,
    approved: boolean,
  ): Promise<{ batch: OperationBatchResult; current: CurrentMovieMetadata }> {
    if (!approved) {
      throw new Error('Explicit approval is required before changing files.');
    }

    const parsedEdits = MovieMetadataEditValuesSchema.parse(request.metadata);
    const { nfoPath, nfoAbsolutePath } = await this.movieNfoPaths(
      request.videoPath,
    );
    const existingNfo = await readOptionalTextFile(nfoAbsolutePath, nfoPath);
    const episode = parseEpisodeFilename(request.videoPath);
    const details = toKodiMetadata(
      episode
        ? await this.tmdb.getTvEpisodeDetails(
            request.tmdbId,
            episode.season,
            episode.episode,
          )
        : await this.tmdb.getMovieDetails(request.tmdbId),
    );
    const editedFields = new Set<KodiNfoField>(
      KodiNfoFieldSchema.options.filter((field) =>
        Object.hasOwn(parsedEdits, field),
      ),
    );
    const locksForMerge = request.lockedFields.filter(
      (field) => !editedFields.has(field),
    );
    const root = episode ? 'episodedetails' : 'movie';
    const merged = mergeKodiNfo(
      existingNfo,
      details,
      locksForMerge,
      episode
        ? {
            root,
            season: episode.season,
            episode: episode.episode,
            showId: request.tmdbId,
          }
        : {},
    );
    const nfo = applyKodiNfoEdits(merged, parsedEdits, root);
    const batch = await this.executor.writeFiles(
      [{ type: 'write_nfo', path: nfoPath, content: nfo }],
      true,
    );

    try {
      this.persistState(
        batch.batchId,
        request.videoPath,
        request.tmdbId,
        request.lockedFields,
      );
    } catch (error) {
      try {
        await this.executor.undoBatch(batch.batchId);
      } catch (undoError) {
        throw new AggregateError(
          [error, undoError],
          'Metadata state could not be saved and the NFO write could not be undone.',
          { cause: undoError },
        );
      }
      throw new Error(
        'Metadata state could not be saved; the NFO write was undone.',
        { cause: error },
      );
    }

    return { batch, current: await this.read(request.videoPath) };
  }

  /** Resolves and validates the NFO path next to a video: root, every folder and the video itself must be real (non-symlink) entries. */
  private async movieNfoPaths(videoPath: string): Promise<{
    nfoPath: string;
    nfoAbsolutePath: string;
  }> {
    const root = await realpath(this.libraryRoot);
    const rootInfo = await lstat(root);
    if (!rootInfo.isDirectory()) {
      throw new Error('The configured movie-library root is not a directory.');
    }
    const { folder, videoName } = parseVideoPath(videoPath);
    let parent = root;
    for (const segment of folder.split('/').filter(Boolean)) {
      parent = resolve(parent, segment);
      const info = await lstat(parent);
      if (info.isSymbolicLink() || !info.isDirectory())
        throw new Error(`Unsafe media folder: ${folder}`);
    }
    const folderPath = resolve(root, folder);
    const folderInfo = await lstat(folderPath);
    if (folderInfo.isSymbolicLink() || !folderInfo.isDirectory()) {
      throw new Error(`Unsafe movie folder: ${folder}`);
    }

    const videoAbsolutePath = resolve(folderPath, videoName);
    const videoInfo = await lstat(videoAbsolutePath);
    if (videoInfo.isSymbolicLink() || !videoInfo.isFile()) {
      throw new Error(`Movie video is not a regular file: ${videoPath}`);
    }
    const nfoName = `${videoStem(videoName)}.nfo`;
    return {
      nfoPath: folder ? `${folder}/${nfoName}` : nfoName,
      nfoAbsolutePath: resolve(folderPath, nfoName),
    };
  }

  /** Reads the accepted TMDB id and field locks saved for a video, if any. */
  private getStoredState(
    videoPath: string,
  ): { tmdbId: number; lockedFields: KodiNfoField[] } | undefined {
    const state = this.database
      .prepare<[string, string], { tmdb_id: number; locked_fields: string }>(
        'SELECT tmdb_id, locked_fields FROM movie_metadata_state WHERE video_path = ? AND media_type = ?',
      )
      .get(videoPath, parseEpisodeFilename(videoPath) ? 'episode' : 'movie');
    if (!state) {
      return undefined;
    }
    const lockedFields: unknown = JSON.parse(state.locked_fields);
    const parsedFields = KodiNfoFieldSchema.array().parse(lockedFields);
    return { tmdbId: state.tmdb_id, lockedFields: parsedFields };
  }

  /**
   * Saves the accepted match and locks, recording the previous values in
   * metadata_state_history under the batch id so undo can restore them. When an
   * episode was moved, the state row follows the file to its new path.
   */
  private persistState(
    batchId: string,
    videoPath: string,
    tmdbId: number,
    lockedFields: readonly KodiNfoField[],
    currentVideoPath = videoPath,
  ): void {
    const previous = this.database
      .prepare<
        [string],
        {
          tmdb_id: number;
          locked_fields: string;
          updated_at: string;
          media_type: string;
        }
      >(
        `SELECT tmdb_id, locked_fields, updated_at, media_type
         FROM movie_metadata_state
         WHERE video_path = ?`,
      )
      .get(videoPath);

    const persist = this.database.transaction(() => {
      this.database
        .prepare(
          `INSERT INTO metadata_state_history
             (batch_id, video_path, previous_tmdb_id,
              previous_locked_fields, previous_updated_at, current_video_path, previous_media_type)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          batchId,
          videoPath,
          previous?.tmdb_id ?? null,
          previous?.locked_fields ?? null,
          previous?.updated_at ?? null,
          currentVideoPath === videoPath ? null : currentVideoPath,
          previous?.media_type ?? 'movie',
        );
      this.database
        .prepare(
          `INSERT INTO movie_metadata_state
             (video_path, tmdb_id, locked_fields, updated_at, media_type)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(video_path) DO UPDATE SET
             tmdb_id = excluded.tmdb_id,
             locked_fields = excluded.locked_fields,
             updated_at = excluded.updated_at, media_type = excluded.media_type`,
        )
        .run(
          currentVideoPath,
          tmdbId,
          JSON.stringify(lockedFields),
          new Date().toISOString(),
          parseEpisodeFilename(currentVideoPath) ? 'episode' : 'movie',
        );
      if (currentVideoPath !== videoPath)
        this.database
          .prepare('DELETE FROM movie_metadata_state WHERE video_path = ?')
          .run(videoPath);
    });
    persist();
  }
}

/** Picks the artwork file name to use: an existing one (stem-kind first, then folder-level kind), else the default stem-kind.jpg. */
async function selectMovieArtwork(
  folderPath: string,
  folder: string,
  filenames: string[],
  stem: string,
  kind: 'poster' | 'fanart',
): Promise<string> {
  const bases = [`${stem}-${kind}`, ...(folder ? [kind] : [])];
  for (const base of bases) {
    for (const extension of ['jpg', 'jpeg', 'png', 'webp']) {
      const name = filenames.find(
        (candidate) =>
          candidate.toLocaleLowerCase('en-US') ===
          `${base}.${extension}`.toLocaleLowerCase('en-US'),
      );
      if (name) {
        await fileExists(
          resolve(folderPath, name),
          folder ? `${folder}/${name}` : name,
        );
        return name;
      }
    }
  }
  return `${stem}-${kind}.jpg`;
}

/** Splits a library path into folder and file name, rejecting traversal segments. */
function parseVideoPath(videoPath: string): {
  folder: string;
  videoName: string;
} {
  const segments = videoPath.split('/');
  if (
    segments.length < 1 ||
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        segment.includes('\\') ||
        /^[a-z]:/i.test(segment),
    )
  ) {
    throw new Error(
      'Movie video path must be a loose file or a file directly inside one movie folder.',
    );
  }
  const folder = segments.slice(0, -1).join('/');
  const videoName = segments.at(-1) ?? '';
  if (!videoName || !extname(videoName)) {
    throw new Error('Movie video path must include a file extension.');
  }
  return { folder, videoName };
}

function videoStem(videoName: string): string {
  const extension = extname(videoName);
  return videoName.slice(0, -extension.length);
}

/** Reads a text file, or null when it does not exist. */
async function readOptionalTextFile(
  absolutePath: string,
  relativePath: string,
): Promise<string | null> {
  if (!(await fileExists(absolutePath, relativePath))) {
    return null;
  }
  return readFile(absolutePath, 'utf8');
}

/** Existence check that refuses symlinks and non-files by throwing, so writes never target them. */
async function fileExists(
  absolutePath: string,
  relativePath: string,
): Promise<boolean> {
  try {
    const info = await lstat(absolutePath);
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new Error(`Unsafe metadata file path: ${relativePath}`);
    }
    return true;
  } catch (error) {
    if (isErrorCode(error, 'ENOENT')) {
      return false;
    }
    throw error;
  }
}

/** Maps TMDB details (overview becomes plot) onto the NFO metadata shape. */
function toKodiMetadata(details: {
  id: number;
  title: string;
  originalTitle: string;
  year: number | null;
  releaseDate: string | null;
  overview: string;
  tagline: string;
  runtime: number | null;
  genres: string[];
  studios: string[];
  directors: string[];
  actors: Array<{ name: string; character: string }>;
  voteAverage: number | null;
  voteCount: number | null;
}): KodiNfoMetadata {
  return {
    tmdbId: details.id,
    title: details.title,
    originalTitle: details.originalTitle,
    year: details.year,
    releaseDate: details.releaseDate,
    plot: details.overview,
    tagline: details.tagline,
    runtime: details.runtime,
    genres: details.genres,
    studios: details.studios,
    directors: details.directors,
    actors: details.actors,
    voteAverage: details.voteAverage,
    voteCount: details.voteCount,
  };
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}
