/**
 * Acceptance of a TMDB candidate for an inbox item, shared by the manual
 * endpoint and the watcher's automatic path: write NFO/artwork, then organize
 * (move) the files. It is all-or-nothing: if a later step fails, earlier
 * batches (metadata, trash replacement) are undone through the executor.
 */
import { lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { ApiMovieMetadataRefreshResponseSchema } from '@reelkeeper/shared';
import {
  formatMovieFolderName,
  formatMovieVideoName,
  planMove,
  parseEpisodeFilename,
} from '@reelkeeper/core';
import type { MovieMovePlan } from '@reelkeeper/core';
import type { SqliteDatabase } from './db/connection.js';
import type { InboxEventBus } from './inbox-events.js';
import { getInboxItem } from './filesystem/library-watcher.js';
import type { InboxItem } from './filesystem/library-watcher.js';
import { scanLibrary } from './filesystem/library-scanner.js';
import { resolveSafeLibraryPath } from './filesystem/library-paths.js';
import type { MovieMetadataWriter } from './filesystem/metadata-writer.js';
import { EpisodeReviewError } from './filesystem/metadata-writer.js';
import type { OperationExecutor } from './filesystem/operation-executor.js';

/** Raised when a movie cannot be placed without risking existing files. */
export class MoviePlacementReviewError extends Error {
  override name = 'MoviePlacementReviewError';

  constructor(
    message: string,
    readonly code?: 'destination_exists',
  ) {
    super(message);
  }
}

/** Writer surface needed here; refresh/refreshEpisode are optional so tests can stub them. */
type AcceptanceMetadataWriter = Pick<MovieMetadataWriter, 'read' | 'edit'> &
  Partial<Pick<MovieMetadataWriter, 'refresh' | 'refreshEpisode'>>;

/** Services the acceptance flow depends on. */
interface AcceptanceOptions {
  database: SqliteDatabase;
  libraryRoot: string;
  metadataWriter: AcceptanceMetadataWriter;
  operationExecutor?: Pick<
    OperationExecutor,
    'executePlan' | 'listHistory' | 'undoBatch'
  >;
  inboxEvents?: InboxEventBus;
}

/** Approved request; organize defaults to true, replaceExisting trashes the occupying copy first. */
interface AcceptanceRequest {
  tmdbId: number;
  approved: true;
  organize?: boolean;
  replaceArtwork?: boolean;
  replaceExisting?: boolean;
}

/** Tracks a trash batch created to free the destination, for rollback. */
interface ReplacementState {
  batchId: string | null;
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
  options: AcceptanceOptions,
  item: InboxItem,
  request: AcceptanceRequest,
) {
  const replacement: ReplacementState = { batchId: null };
  // Runs under the library lock, re-reading the item so a stale snapshot is never used.
  const accept = async () => {
    const current = getInboxItem(options.database, item.id);
    if (!current?.videoPath || current.status === 'missing')
      throw new Error('The video is no longer available for acceptance.');
    if (parseEpisodeFilename(current.videoPath)) {
      const info = await lstat(
        await resolveSafeLibraryPath(options.libraryRoot, current.videoPath),
      );
      // Episodes are only accepted once the file is unchanged since the watcher
      // fingerprinted it (size and mtime), i.e. it has finished copying.
      const signature = JSON.stringify([
        { path: current.videoPath, size: info.size, mtimeMs: info.mtimeMs },
      ]);
      if (signature !== current.fileSignature)
        throw new EpisodeReviewError(
          'The episode changed; wait for it to stabilize before acceptance.',
        );
    }
    try {
      return await acceptInboxCandidateUnlocked(
        options,
        current,
        request,
        replacement,
      );
    } catch (error) {
      // Any failure restores the copy that was moved to the trash to make room.
      if (replacement.batchId && options.operationExecutor) {
        try {
          await options.operationExecutor.undoBatch(replacement.batchId);
        } catch (undoError) {
          throw new AggregateError(
            [error, undoError],
            'Acceptance failed and the replaced movie could not be restored from the trash.',
            { cause: undoError },
          );
        }
      }
      throw error;
    }
  };
  return options.inboxEvents
    ? options.inboxEvents.withLibraryLock(accept)
    : accept();
}

/**
 * Moves the existing movie folder that occupies the destination to the
 * reversible trash. Refuses folders that are not plain directories, that
 * contain the item itself, or that hold TV episodes.
 */
async function trashExistingDestination(
  options: AcceptanceOptions & {
    operationExecutor: NonNullable<AcceptanceOptions['operationExecutor']>;
  },
  item: InboxItem,
  folderName: string,
  replacement: ReplacementState,
): Promise<void> {
  const { libraryRoot, database, operationExecutor: executor } = options;
  if (item.videoPath?.startsWith(`${folderName}/`)) {
    throw new MoviePlacementReviewError(
      'Impossibile sostituire: il video si trova già nella cartella di destinazione.',
    );
  }
  const info = await lstat(
    await resolveSafeLibraryPath(libraryRoot, folderName),
  ).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) {
    throw new MoviePlacementReviewError(
      'Impossibile sostituire: la destinazione non è una normale cartella di film.',
    );
  }
  const scan = await scanLibrary(libraryRoot);
  const holdsEpisodes = scan.entries.some(
    (entry) =>
      entry.kind === 'existing_folder' &&
      (entry.folderPath === folderName ||
        entry.folderPath.startsWith(`${folderName}/`)) &&
      entry.videoPaths.some((path) => parseEpisodeFilename(path)),
  );
  if (holdsEpisodes) {
    throw new MoviePlacementReviewError(
      'Impossibile sostituire: la destinazione contiene episodi di una serie.',
    );
  }
  const trashRoot = '.reelkeeper-trash';
  const trashPath = `${trashRoot}/${randomUUID()}`;
  const operations: MovieMovePlan['operations'] = [];
  if (!scan.existingPaths.includes(trashRoot)) {
    operations.push({ type: 'mkdir', to: trashRoot });
  }
  operations.push({ type: 'move', from: folderName, to: trashPath });
  const result = await executor.executePlan(
    {
      status: 'ready',
      reviewReason: null,
      requiresApproval: true,
      operations,
    },
    true,
  );
  replacement.batchId = result.batchId;

  // The replaced movie's rows follow its files into the trash so the new copy
  // can take over the unique paths; undoing the trash lets the scanner re-add them.
  const affected = database
    .prepare<[string, string, string], { id: string }>(
      `SELECT id FROM inbox_items
       WHERE source_path = ? OR substr(source_path, 1, length(?) + 1) = ? || '/'`,
    )
    .all(folderName, folderName, folderName);
  database.transaction(() => {
    database
      .prepare(
        `UPDATE inbox_items
         SET source_path = ? || substr(source_path, length(?) + 1),
             video_path = CASE WHEN video_path IS NULL THEN NULL
                               ELSE ? || substr(video_path, length(?) + 1) END,
             status = 'missing', updated_at = ?
         WHERE source_path = ? OR substr(source_path, 1, length(?) + 1) = ? || '/'`,
      )
      .run(
        trashPath,
        folderName,
        trashPath,
        folderName,
        new Date().toISOString(),
        folderName,
        folderName,
        folderName,
      );
    database
      .prepare(
        `UPDATE movie_metadata_state
         SET video_path = ? || substr(video_path, length(?) + 1)
         WHERE substr(video_path, 1, length(?) + 1) = ? || '/'`,
      )
      .run(trashPath, folderName, folderName, folderName);
  })();
  for (const { id } of affected) {
    const row = getInboxItem(database, id);
    if (row) options.inboxEvents?.publish(row);
  }
}

/**
 * Moves the video and linked files of an existing episode that occupy the
 * destination to the reversible trash as one batch, and re-homes the rows
 * that reference them so the incoming copy can take over the unique paths.
 */
async function trashExistingFiles(
  options: AcceptanceOptions & {
    operationExecutor: NonNullable<AcceptanceOptions['operationExecutor']>;
  },
  files: string[],
  replacement: ReplacementState,
): Promise<void> {
  const { libraryRoot, database, operationExecutor: executor } = options;
  const trashRoot = '.reelkeeper-trash';
  const trashId = randomUUID();
  const trashExists = await lstat(
    await resolveSafeLibraryPath(libraryRoot, trashRoot),
  )
    .then(() => true)
    .catch(() => false);
  const moves = files.map((from, index) => ({
    from,
    to: `${trashRoot}/${trashId}-${index}`,
  }));
  const operations: MovieMovePlan['operations'] = [
    ...(trashExists ? [] : [{ type: 'mkdir' as const, to: trashRoot }]),
    ...moves.map(({ from, to }) => ({ type: 'move' as const, from, to })),
  ];
  const result = await executor.executePlan(
    {
      status: 'ready',
      reviewReason: null,
      requiresApproval: true,
      operations,
    },
    true,
  );
  replacement.batchId = result.batchId;

  const affected = new Set<string>();
  database.transaction(() => {
    for (const { from, to } of moves) {
      for (const row of database
        .prepare<[string, string], { id: string }>(
          'SELECT id FROM inbox_items WHERE source_path = ? OR video_path = ?',
        )
        .all(from, from)) {
        affected.add(row.id);
      }
      database
        .prepare(
          `UPDATE inbox_items
           SET source_path = CASE WHEN source_path = ? THEN ? ELSE source_path END,
               video_path = CASE WHEN video_path = ? THEN ? ELSE video_path END,
               status = 'missing', updated_at = ?
           WHERE source_path = ? OR video_path = ?`,
        )
        .run(from, to, from, to, new Date().toISOString(), from, from);
      database
        .prepare(
          'UPDATE movie_metadata_state SET video_path = ? WHERE video_path = ?',
        )
        .run(to, from);
    }
  })();
  for (const id of affected) {
    const row = getInboxItem(database, id);
    if (row) options.inboxEvents?.publish(row);
  }
}

/**
 * The acceptance steps without locking. Episodes go through refreshEpisode; movies
 * are pre-planned first (so a bad placement fails before anything is written),
 * then metadata is written, then files are moved. A failed move undoes the metadata batch.
 */
async function acceptInboxCandidateUnlocked(
  options: AcceptanceOptions,
  item: InboxItem,
  request: AcceptanceRequest,
  replacement: ReplacementState,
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
      const executor = options.operationExecutor;
      const result = await options.metadataWriter.refreshEpisode(
        {
          tmdbId: request.tmdbId,
          videoPath: item.videoPath,
          replaceArtwork: request.replaceArtwork,
        },
        request.approved,
        request.organize ?? true,
        () => activity?.update('organizing'),
        request.replaceExisting
          ? (files) =>
              trashExistingFiles(
                { ...options, operationExecutor: executor },
                files,
                replacement,
              )
          : undefined,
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
    if ((request.organize ?? true) && options.operationExecutor) {
      const first = await planInboxMovie(
        options.libraryRoot,
        item,
        request.tmdbId,
      );
      const folderName = first.folderName;
      // Replacement is the only way past a destination collision, and only when the
      // caller asked for it; otherwise the placement is refused untouched.
      let plan = first.plan;
      if (
        plan.status === 'review' &&
        plan.reviewReason === 'destination_exists' &&
        request.replaceExisting &&
        folderName
      ) {
        await trashExistingDestination(
          { ...options, operationExecutor: options.operationExecutor },
          item,
          folderName,
          replacement,
        );
        plan = (await planInboxMovie(options.libraryRoot, item, request.tmdbId))
          .plan;
      }
      if (plan.status === 'review') {
        throw new MoviePlacementReviewError(
          `Impossibile organizzare il film: ${plan.reviewReason}. Nessun file è stato modificato.`,
          plan.reviewReason === 'destination_exists'
            ? 'destination_exists'
            : undefined,
        );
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
        if (organization.status === 'review') {
          throw new MoviePlacementReviewError(
            'Impossibile organizzare il film: la destinazione richiede una verifica.',
          );
        }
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

/**
 * Records a move so undo can restore the inbox row, then points the row at the new path.
 * stable_intervals is set to 3 so the moved file is not treated as still changing.
 */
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

/**
 * Moves a movie into its folder and updates inbox and metadata-state rows in one
 * transaction, saving the previous values for undo. If persisting fails, the
 * filesystem move is undone so rows and files never disagree.
 */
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
  const { plan, folderName } = await planInboxMovie(libraryRoot, item, tmdbId);
  if (plan.status === 'no_op') {
    return { batchId: null, status: 'no_op' };
  }
  if (plan.status !== 'ready' || !folderName) {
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

/**
 * Plans the placement of a movie for the chosen TMDB candidate.
 *
 * @param libraryRoot Absolute library root.
 * @param item Inbox item being accepted.
 * @param tmdbId Selected TMDB candidate.
 * @returns The move plan and the destination folder name, if any.
 */
export async function planInboxMovie(
  libraryRoot: string,
  item: InboxItem,
  tmdbId: number,
): Promise<{ plan: MovieMovePlan; folderName: string | null }> {
  const review = (reason: MovieMovePlan['reviewReason']) => ({
    plan: {
      status: 'review' as const,
      reviewReason: reason,
      requiresApproval: false,
      operations: [],
    },
    folderName: null,
  });
  const candidate = item.candidates.find(
    (entry) => entry.candidate.id === tmdbId,
  );
  if (!candidate) {
    return review('invalid_title');
  }
  if (candidate.candidate.year == null) {
    return review('missing_year');
  }

  const folderName = formatMovieFolderName(
    candidate.candidate.title,
    candidate.candidate.year,
  );
  if (!folderName) {
    return review('invalid_title');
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
    return review('ambiguous_layout');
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

  return { plan, folderName };
}
