/**
 * Library watcher and persistent inbox. Polls the library, records each video's
 * file signature, promotes files to recognition only after they stay unchanged
 * for enough polls, recognizes one item at a time and optionally auto-accepts
 * high-confidence matches. State lives in the inbox_items SQLite table.
 */
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ScoredMovieCandidate } from '@reelkeeper/core';
import { parseEpisodeFilename } from '@reelkeeper/core';
import { ScoredMovieCandidateSchema } from '@reelkeeper/shared';
import { z } from 'zod';
import type { SqliteDatabase } from '../db/connection.js';
import {
  recognizeMovieFilename,
  type MovieSearchProvider,
} from '../recognizer.js';
import { scanLibrary } from './library-scanner.js';
import type { InboxEventBus } from '../inbox-events.js';

/**
 * Lifecycle of an inbox item:
 * observing -> queued (file stable) -> processing -> candidates_found | needs_review | error;
 * organized marks an already correctly placed movie; missing marks a vanished file.
 * A changed file signature resets the item to observing; processing items
 * are re-queued at startup.
 */
export type InboxStatus =
  | 'observing'
  | 'queued'
  | 'processing'
  | 'candidates_found'
  | 'needs_review'
  | 'error'
  | 'missing'
  | 'organized';

/** Subset of inbox_items columns the watcher needs. */
interface InboxRow {
  id: string;
  source_path: string;
  video_path: string | null;
  file_signature: string;
  stable_intervals: number;
  last_sampled_at: number;
  status: InboxStatus;
  media_type: 'movie' | 'episode';
}

/**
 * One file (or folder with several videos) seen by a scan. The signature is a JSON
 * of path/size/mtime for every video: any change means the file is still being written.
 */
interface ObservedFile {
  sourcePath: string;
  videoPath: string | null;
  videoPaths: string[];
  signature: string;
  organized: boolean;
}

const ScoredMovieCandidatesSchema = z.array(ScoredMovieCandidateSchema);

/**
 * Persisted queue item exposed for inbox views and later API endpoints.
 */
/** Inbox row with parsed candidates and the accepted TMDB id from movie_metadata_state. */
export interface InboxItem {
  id: string;
  sourcePath: string;
  videoPath: string | null;
  fileSignature: string;
  stableIntervals: number;
  status: InboxStatus;
  parsedTitle: string | null;
  parsedYear: number | null;
  candidates: ScoredMovieCandidate[];
  reviewReason: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
  accepted: boolean;
  acceptedTmdbId: number | null;
  mediaType?: 'movie' | 'episode';
  season?: number | null;
  episode?: number | null;
}

/**
 * An expected conflict while trying to rematch an inbox item.
 */
export class InboxRematchError extends Error {
  readonly statusCode: 404 | 409;

  constructor(message: string, statusCode: 404 | 409) {
    super(message);
    this.name = 'InboxRematchError';
    this.statusCode = statusCode;
  }
}

// Consecutive empty scans tolerated before items are marked missing.
const EMPTY_SCANS_BEFORE_MISSING = 3;

/**
 * Polls the library, waits for stable files, and recognizes one item
 * at a time without making filesystem changes.
 */
export class LibraryWatcher {
  private readonly database: SqliteDatabase;
  private readonly libraryRoot: string;
  private readonly provider: MovieSearchProvider;
  private readonly pollIntervalMs: number;
  private readonly stablePolls: number;
  private readonly onError: (error: Error) => void;
  private readonly onInboxItemUpdated: ((item: InboxItem) => void) | undefined;
  private readonly inboxEvents: InboxEventBus | undefined;
  private readonly acceptCandidate:
    ((item: InboxItem, tmdbId: number) => Promise<void>) | undefined;
  // Tracks an in-flight automatic acceptance so scans wait for it to finish.
  private acceptancePromise: Promise<void> | undefined;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | undefined;
  private pollPromise: Promise<void> | undefined;
  private workerPromise: Promise<void> | undefined;
  private paused: boolean;
  private automaticWrites: boolean;
  private readonly exclusions: string[];
  private consecutiveEmptyScans = 0;

  /**
   * Creates the watcher and its single-worker recognition queue.
   *
   * @param options Database, library, timing, provider, and error callback.
   * @throws If polling or stability settings are invalid.
   */
  constructor(options: {
    database: SqliteDatabase;
    libraryRoot: string;
    provider: MovieSearchProvider;
    pollIntervalMs: number;
    stablePolls: number;
    onError: (error: Error) => void;
    onInboxItemUpdated?: (item: InboxItem) => void;
    inboxEvents?: InboxEventBus;
    acceptCandidate?: (item: InboxItem, tmdbId: number) => Promise<void>;
    now?: () => number;
    paused?: boolean;
    automaticWrites?: boolean;
    exclusions?: string[];
  }) {
    if (
      !Number.isSafeInteger(options.pollIntervalMs) ||
      options.pollIntervalMs <= 0 ||
      options.pollIntervalMs > 2_147_483_647
    ) {
      throw new Error('Watcher poll interval must be a positive whole number.');
    }
    if (
      !Number.isSafeInteger(options.stablePolls) ||
      options.stablePolls <= 0
    ) {
      throw new Error(
        'Watcher stability polls must be a positive whole number.',
      );
    }
    this.database = options.database;
    this.libraryRoot = options.libraryRoot;
    this.provider = options.provider;
    this.pollIntervalMs = options.pollIntervalMs;
    this.stablePolls = options.stablePolls;
    this.onError = options.onError;
    this.onInboxItemUpdated = options.onInboxItemUpdated;
    this.inboxEvents = options.inboxEvents;
    this.acceptCandidate = options.acceptCandidate;
    this.now = options.now ?? Date.now;
    this.paused = options.paused ?? false;
    this.automaticWrites = options.automaticWrites ?? true;
    this.exclusions = options.exclusions ?? [];
  }

  /**
   * Recovers interrupted items, scans immediately, then starts polling.
   *
   * @throws If recovery or the initial scan fails.
   */
  async start(): Promise<void> {
    if (this.timer) {
      return;
    }
    this.database
      .prepare(
        `UPDATE inbox_items
         SET status = 'queued', updated_at = ?
         WHERE status = 'processing'`,
      )
      .run(new Date().toISOString());
    this.requeueRecognizedNumbering();
    await this.pollOnce();
    this.timer = setInterval(() => {
      void this.pollOnce().catch((error: unknown) =>
        this.onError(toError(error)),
      );
    }, this.pollIntervalMs);
  }

  /** Retries episodes once rejected for numbering that the parser now supports. */
  private requeueRecognizedNumbering(): void {
    const rows = this.database
      .prepare<[], { id: string; source_path: string; video_path: string }>(
        `SELECT id, source_path, video_path FROM inbox_items
         WHERE status = 'needs_review'
           AND review_reason = 'unsupported_episode_numbering'`,
      )
      .all();
    const requeue = this.database.prepare(
      `UPDATE inbox_items
       SET status = 'queued', review_reason = NULL, candidates = '[]',
           stable_intervals = 0, updated_at = ?
       WHERE id = ?`,
    );
    const now = new Date().toISOString();
    for (const row of rows) {
      const parsed = parseEpisodeFilename(row.video_path ?? row.source_path);
      if (parsed?.numbering === 'season_episode') requeue.run(now, row.id);
    }
  }

  /**
   * Stops polling and waits for active scans and recognition work to finish.
   */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    await this.waitForIdle();
  }

  /** Paused watchers keep scanning but do not start recognition. */
  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  /** Toggles automatic acceptance of high-confidence matches. */
  setAutomaticWrites(enabled: boolean): void {
    this.automaticWrites = enabled;
  }

  /** Replaces the exclusion patterns in place. */
  setExclusions(exclusions: string[]): void {
    this.exclusions.splice(0, this.exclusions.length, ...exclusions);
  }

  /**
   * Runs one scan; concurrent callers share the same scan.
   *
   * @returns When observations have been persisted and queue work has started.
   * @throws If scanning or queue-state persistence fails.
   */
  async pollOnce(): Promise<void> {
    if (!this.pollPromise) {
      this.pollPromise = this.scanAndRecord().finally(() => {
        this.pollPromise = undefined;
      });
    }
    await this.pollPromise;
    this.startWorker();
  }

  /**
   * Waits for current recognition work to drain.
   */
  async waitForIdle(): Promise<void> {
    while (this.pollPromise || this.workerPromise) {
      await Promise.all(
        [this.pollPromise, this.workerPromise].filter(isPromise),
      );
    }
  }

  /** Scans under the library lock, after any automatic acceptance has finished, so a scan never sees half-moved files. */
  private async scanAndRecord(): Promise<void> {
    await this.acceptancePromise;
    if (this.inboxEvents) {
      await this.inboxEvents.withLibraryLock(() =>
        this.scanAndRecordUnlocked(),
      );
    } else {
      await this.scanAndRecordUnlocked();
    }
  }

  /**
   * Observes every video, records the observations, then marks vanished items
   * missing. Episodes are tracked per file; a movie folder with exactly one video
   * is tracked by that video, otherwise by the folder (and later needs review).
   */
  private async scanAndRecordUnlocked(): Promise<void> {
    const scan = await scanLibrary(this.libraryRoot);
    const root = resolve(this.libraryRoot);
    const observations: ObservedFile[] = [];

    for (const entry of scan.entries) {
      const entryPath =
        entry.kind === 'loose_file' ? entry.sourcePath : entry.folderPath;
      if (this.isExcluded(entryPath)) continue;
      if (entry.kind === 'loose_file') {
        const observation = await observeVideo(root, entry.sourcePath, [
          entry.sourcePath,
        ]);
        if (observation) {
          observations.push(observation);
        }
        continue;
      }

      const episodes = entry.videoPaths.filter((path) =>
        parseEpisodeFilename(path),
      );
      for (const path of episodes) {
        const observation = await observeVideo(root, path, [path]);
        if (observation) observations.push(observation);
      }
      const moviePaths = entry.videoPaths.filter(
        (path) => !parseEpisodeFilename(path),
      );
      if (!moviePaths.length) continue;
      const sourcePath =
        moviePaths.length === 1
          ? (moviePaths[0] ?? entry.folderPath)
          : entry.folderPath;
      const observation = await observeVideo(
        root,
        sourcePath,
        moviePaths,
        moviePaths.length === 1 ? sourcePath : null,
        entry.videoPaths.length === 1 &&
          moviePaths.length === 1 &&
          isOrganizedMovieFolder(
            entry.folderPath,
            sourcePath,
            entry.companions,
          ),
      );
      if (observation) {
        observations.push(observation);
      }
    }

    const seenPaths = new Set(observations.map(({ sourcePath }) => sourcePath));
    const sampledAt = this.now();
    const now = new Date(sampledAt).toISOString();
    for (const observation of observations) {
      this.recordObservation(observation, now, sampledAt);
    }

    const existingRows = this.database
      .prepare<[], { id: string; source_path: string }>(
        "SELECT id, source_path FROM inbox_items WHERE status != 'missing'",
      )
      .all();
    const markMissing = this.database.prepare(
      `UPDATE inbox_items
       SET status = 'missing', updated_at = ?
       WHERE source_path = ?`,
    );
    // An empty scan of a library that had items usually means an unmounted
    // share; require repeated confirmation before discarding recognition state.
    if (observations.length === 0 && existingRows.length > 0) {
      this.consecutiveEmptyScans += 1;
      if (this.consecutiveEmptyScans < EMPTY_SCANS_BEFORE_MISSING) {
        this.onError(
          new Error(
            'The library scan found no videos; existing items were kept. Check that the library is mounted.',
          ),
        );
        return;
      }
    } else {
      this.consecutiveEmptyScans = 0;
    }
    for (const row of existingRows) {
      if (!seenPaths.has(row.source_path)) {
        markMissing.run(now, row.source_path);
        this.publishInboxItem(row.id);
      }
    }
  }

  /**
   * Stable-poll logic. A new file starts at 0 stable intervals. A changed signature
   * (or a reappearing file) resets the item and clears stale recognition data.
   * An unchanged file counts as one stable interval only if at least one poll
   * interval has passed since the last sample; after stablePolls intervals an
   * observing item becomes queued (or needs_review when the folder holds several
   * videos). Organized items are only touched to refresh last_seen_at.
   */
  private recordObservation(
    observation: ObservedFile,
    now: string,
    sampledAt: number,
  ): void {
    const existing = this.database
      .prepare<[string], InboxRow>(
        `SELECT id, source_path, video_path, file_signature, media_type,
                stable_intervals, last_sampled_at, status
         FROM inbox_items WHERE source_path = ?`,
      )
      .get(observation.sourcePath);

    const mediaType = parseEpisodeFilename(
      observation.videoPath ?? observation.sourcePath,
    )
      ? 'episode'
      : 'movie';
    if (!existing) {
      const id = randomUUID();
      this.database
        .prepare(
          `INSERT INTO inbox_items (
             id, source_path, video_path, file_signature, stable_intervals,
             last_sampled_at, status, candidates, created_at, updated_at,
             last_seen_at, media_type
           ) VALUES (?, ?, ?, ?, 0, ?, ?, '[]', ?, ?, ?, ?)`,
        )
        .run(
          id,
          observation.sourcePath,
          observation.videoPath,
          observation.signature,
          sampledAt,
          observation.organized ? 'organized' : 'observing',
          now,
          now,
          now,
          mediaType,
        );
      this.publishInboxItem(id);
      return;
    }

    const changed =
      existing.file_signature !== observation.signature ||
      existing.media_type !== mediaType ||
      existing.status === 'missing';
    const organizedStatus = observation.organized ? 'organized' : 'observing';
    if (
      changed ||
      (observation.organized && existing.status !== 'organized') ||
      (!observation.organized && existing.status === 'organized')
    ) {
      this.database
        .prepare(
          `UPDATE inbox_items
           SET video_path = ?, file_signature = ?, media_type = ?, stable_intervals = 0,
               last_sampled_at = ?, status = ?,
               parsed_title = CASE WHEN ? THEN NULL ELSE parsed_title END,
               parsed_year = CASE WHEN ? THEN NULL ELSE parsed_year END,
               candidates = CASE WHEN ? THEN '[]' ELSE candidates END,
               review_reason = CASE WHEN ? THEN NULL ELSE review_reason END,
               error_message = CASE WHEN ? THEN NULL ELSE error_message END,
               updated_at = ?, last_seen_at = ?
           WHERE id = ?`,
        )
        .run(
          observation.videoPath,
          observation.signature,
          mediaType,
          sampledAt,
          organizedStatus,
          Number(changed),
          Number(changed),
          Number(changed),
          Number(changed),
          Number(changed),
          now,
          now,
          existing.id,
        );
      this.publishInboxItem(existing.id);
      return;
    }

    if (observation.organized) {
      this.database
        .prepare('UPDATE inbox_items SET last_seen_at = ? WHERE id = ?')
        .run(now, existing.id);
      return;
    }

    if (sampledAt - existing.last_sampled_at < this.pollIntervalMs) {
      this.database
        .prepare('UPDATE inbox_items SET last_seen_at = ? WHERE id = ?')
        .run(now, existing.id);
      return;
    }

    const stableIntervals = existing.stable_intervals + 1;
    let status = existing.status;
    let reviewReason: string | null = null;
    if (status === 'observing' && stableIntervals >= this.stablePolls) {
      if (observation.videoPath === null) {
        status = 'needs_review';
        reviewReason = 'multiple_videos';
      } else {
        status = 'queued';
      }
    }

    this.database
      .prepare(
        `UPDATE inbox_items
         SET stable_intervals = ?, status = ?, review_reason = COALESCE(?, review_reason),
             last_sampled_at = ?, updated_at = ?, last_seen_at = ?
         WHERE id = ?`,
      )
      .run(
        stableIntervals,
        status,
        reviewReason,
        sampledAt,
        now,
        now,
        existing.id,
      );
    if (status !== existing.status) {
      this.publishInboxItem(existing.id);
    }
  }

  /** Starts the single-worker queue unless paused or already running; restarts itself if items were queued meanwhile. */
  private startWorker(): void {
    if (this.paused) {
      return;
    }
    if (this.workerPromise) {
      return;
    }
    this.workerPromise = this.drainQueue()
      .catch((error: unknown) => this.onError(toError(error)))
      .finally(() => {
        this.workerPromise = undefined;
        if (this.hasQueuedItems()) {
          this.startWorker();
        }
      });
  }

  /** Processes queued items oldest first, one at a time; when empty, runs automatic acceptance. */
  private async drainQueue(): Promise<void> {
    while (true) {
      const item = this.database
        .prepare<[], InboxRow>(
          `SELECT id, source_path, video_path, file_signature,
                  stable_intervals, status
           FROM inbox_items
           WHERE status = 'queued'
           ORDER BY created_at, id
           LIMIT 1`,
        )
        .get();
      if (!item) {
        await this.acceptHighConfidenceItems();
        return;
      }
      this.database
        .prepare(
          `UPDATE inbox_items
           SET status = 'processing', updated_at = ?
           WHERE id = ? AND status = 'queued'`,
        )
        .run(new Date().toISOString(), item.id);
      this.publishInboxItem(item.id);
      await this.processItem(item);
    }
  }

  /**
   * Auto-accepts an item only when the best score is strictly above 90 (exactly 90
   * needs manual review), no other candidate ties it, and the file is unchanged
   * since it was fingerprinted. A failure marks the item as error and never aborts the rest.
   */
  private async acceptHighConfidenceItems(): Promise<void> {
    if (!this.acceptCandidate || !this.automaticWrites) {
      return;
    }
    await this.pollPromise;
    const accept = this.acceptCandidate;
    this.acceptancePromise = (async () => {
      for (const item of listInboxItems(this.database)) {
        if (
          item.accepted ||
          !item.videoPath ||
          item.status !== 'candidates_found'
        ) {
          continue;
        }
        const best = item.candidates.reduce<ScoredMovieCandidate | undefined>(
          (current, candidate) =>
            !current || candidate.score > current.score ? candidate : current,
          undefined,
        );
        if (!best || best.score <= 90) {
          continue;
        }
        if (item.candidates.some((c) => c !== best && c.score === best.score)) {
          continue;
        }
        try {
          const signature = await signatureForVideo(
            resolve(this.libraryRoot),
            item.videoPath,
          );
          if (signature !== item.fileSignature) {
            continue;
          }
          await accept(item, best.candidate.id);
        } catch (error) {
          this.database
            .prepare(
              `UPDATE inbox_items
               SET status = 'error', error_message = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(
              `Automatic acceptance failed: ${errorMessage(error)}`,
              new Date().toISOString(),
              item.id,
            );
          this.onError(toError(error));
        }
        this.publishInboxItem(item.id);
      }
    })();
    try {
      await this.acceptancePromise;
    } finally {
      this.acceptancePromise = undefined;
    }
  }

  /**
   * Recognizes one item. The file signature is checked before and after the
   * (slow) TMDB lookup, and the final UPDATE is conditioned on status and
   * signature, so results for a file that changed meanwhile are discarded.
   */
  private async processItem(item: InboxRow): Promise<void> {
    if (!item.video_path) {
      this.setReview(item, 'multiple_videos');
      return;
    }

    const activity = this.inboxEvents?.beginActivity(
      'analyzing',
      item.video_path,
    );
    try {
      const currentSignature = await signatureForVideo(
        resolve(this.libraryRoot),
        item.video_path,
      );
      if (currentSignature !== item.file_signature) {
        return;
      }

      const recognition = await recognizeMovieFilename(
        item.video_path,
        this.provider,
      );
      const finalSignature = await signatureForVideo(
        resolve(this.libraryRoot),
        item.video_path,
      );
      if (finalSignature !== item.file_signature) {
        return;
      }

      const status = recognition.status;
      this.database
        .prepare(
          `UPDATE inbox_items
           SET status = ?, parsed_title = ?, parsed_year = ?, candidates = ?,
               review_reason = ?, error_message = NULL, updated_at = ?
           WHERE id = ? AND status = 'processing' AND file_signature = ?`,
        )
        .run(
          status,
          recognition.parsed?.title ?? null,
          recognition.parsed?.year ?? null,
          JSON.stringify(recognition.candidates),
          recognition.reviewReason,
          new Date().toISOString(),
          item.id,
          item.file_signature,
        );
      this.publishInboxItem(item.id);
    } catch (error) {
      this.database
        .prepare(
          `UPDATE inbox_items
           SET status = 'error', error_message = ?, updated_at = ?
           WHERE id = ? AND status = 'processing' AND file_signature = ?`,
        )
        .run(
          errorMessage(error),
          new Date().toISOString(),
          item.id,
          item.file_signature,
        );
      this.publishInboxItem(item.id);
    } finally {
      activity?.finish();
    }
  }

  /** Sends an item to manual review with a reason. */
  private setReview(item: InboxRow, reason: string): void {
    this.database
      .prepare(
        `UPDATE inbox_items
         SET status = 'needs_review', review_reason = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(reason, new Date().toISOString(), item.id);
    this.publishInboxItem(item.id);
  }

  /** Notifies subscribers; a failure to read or publish is reported, not thrown. */
  private publishInboxItem(id: string): void {
    if (!id) {
      return;
    }
    try {
      const item = getInboxItem(this.database, id);
      if (item) {
        this.onInboxItemUpdated?.(item);
      }
    } catch (error) {
      this.onError(toError(error));
    }
  }

  /** Case-insensitive match of a library-relative path against prefixes or wildcard (star, question mark) globs. */
  private isExcluded(path: string): boolean {
    const normalized = path.replaceAll('\\', '/').toLowerCase();
    return this.exclusions.some((pattern) => {
      const normalizedPattern = pattern
        .replaceAll('\\', '/')
        .replace(/[/]+$/, '')
        .toLowerCase();
      if (!normalizedPattern) return false;
      if (normalizedPattern.includes('*') || normalizedPattern.includes('?')) {
        const escaped = normalizedPattern
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replaceAll('*', '.*')
          .replaceAll('?', '.');
        return new RegExp(`^${escaped}(?:/.*)?$`).test(normalized);
      }
      return (
        normalized === normalizedPattern ||
        normalized.startsWith(`${normalizedPattern}/`)
      );
    });
  }

  /** True when at least one item is waiting for recognition. */
  private hasQueuedItems(): boolean {
    return Boolean(
      this.database
        .prepare<[], { id: string }>(
          "SELECT id FROM inbox_items WHERE status = 'queued' LIMIT 1",
        )
        .get(),
    );
  }
}

/**
 * Lists persisted inbox items in creation order.
 *
 * @param database Open ReelKeeper SQLite connection.
 * @returns Validated queue rows with candidate payloads parsed from JSON.
 */
export function listInboxItems(database: SqliteDatabase): InboxItem[] {
  return database
    .prepare<[], RawInboxItem>(`${INBOX_ITEM_SELECT} ORDER BY created_at, id`)
    .all()
    .map((row) => toInboxItem(row, database));
}

/**
 * Retrieves one persisted inbox item.
 *
 * @param database Open ReelKeeper SQLite connection.
 * @param id Inbox item identifier.
 * @returns The item, or undefined when it does not exist.
 */
export function getInboxItem(
  database: SqliteDatabase,
  id: string,
): InboxItem | undefined {
  const row = database
    .prepare<[string], RawInboxItem>(`${INBOX_ITEM_SELECT} WHERE id = ?`)
    .get(id);
  return row ? toInboxItem(row, database) : undefined;
}

/**
 * Reruns filename recognition and replaces the stored candidates.
 *
 * @param database Open ReelKeeper SQLite connection.
 * @param libraryRoot Absolute movie-library root.
 * @param id Inbox item identifier.
 * @param provider TMDB-compatible movie search provider.
 * @returns The updated persistent inbox item.
 * @throws If the item or video is unavailable or changes during recognition.
 */
export async function rematchInboxItem(
  database: SqliteDatabase,
  libraryRoot: string,
  id: string,
  provider: MovieSearchProvider,
): Promise<InboxItem> {
  const item = getInboxItem(database, id);
  if (!item) {
    throw new InboxRematchError('Inbox item not found.', 404);
  }
  if (!item.videoPath || item.status === 'missing') {
    throw new InboxRematchError(
      'This inbox item does not have an available single video to rematch.',
      409,
    );
  }
  if (
    item.status !== 'candidates_found' &&
    item.status !== 'needs_review' &&
    item.status !== 'error' &&
    item.status !== 'organized'
  ) {
    throw new InboxRematchError(
      'Wait for initial recognition to finish before rematching.',
      409,
    );
  }

  const root = resolve(libraryRoot);
  const before = await signatureForVideo(root, item.videoPath);
  if (before !== item.fileSignature) {
    throw new InboxRematchError(
      'The video changed; wait for it to stabilize before rematching.',
      409,
    );
  }

  const recognition = await recognizeMovieFilename(item.videoPath, provider);
  const after = await signatureForVideo(root, item.videoPath);
  if (after !== before) {
    throw new InboxRematchError(
      'The video changed during rematching; wait for it to stabilize.',
      409,
    );
  }

  const result = database
    .prepare(
      `UPDATE inbox_items
       SET status = ?, parsed_title = ?, parsed_year = ?, candidates = ?,
           review_reason = ?, error_message = NULL, updated_at = ?
       WHERE id = ? AND file_signature = ? AND status != 'missing'`,
    )
    .run(
      recognition.status,
      recognition.parsed?.title ?? null,
      recognition.parsed?.year ?? null,
      JSON.stringify(recognition.candidates),
      recognition.reviewReason,
      new Date().toISOString(),
      item.id,
      item.fileSignature,
    );
  if (result.changes !== 1) {
    throw new InboxRematchError(
      'The inbox item changed while rematching; refresh and try again.',
      409,
    );
  }

  const updatedItem = getInboxItem(database, item.id);
  if (!updatedItem) {
    throw new Error(`Inbox item ${item.id} disappeared after rematching.`);
  }
  return updatedItem;
}

/** Inbox row as selected, with candidates still JSON text. */
type RawInboxItem = Omit<
  InboxItem,
  'candidates' | 'accepted' | 'acceptedTmdbId'
> & {
  candidates: string;
};

/** Column aliases mapping snake_case columns onto InboxItem fields. */
const INBOX_ITEM_SELECT = `SELECT id, source_path AS sourcePath,
                                  video_path AS videoPath,
                                  file_signature AS fileSignature,
                                  stable_intervals AS stableIntervals,
                                  status, parsed_title AS parsedTitle,
                                  parsed_year AS parsedYear, candidates,
                                  review_reason AS reviewReason,
                                  error_message AS errorMessage,
                                  created_at AS createdAt,
                                  updated_at AS updatedAt,
                                  last_seen_at AS lastSeenAt
                           FROM inbox_items`;

/** Builds an InboxItem, validating candidates and looking up the accepted TMDB id for the video. */
function toInboxItem(row: RawInboxItem, database: SqliteDatabase): InboxItem {
  const episode = parseEpisodeFilename(row.videoPath ?? row.sourcePath);
  const candidates = parseCandidates(row.candidates);
  const state = row.videoPath
    ? database
        .prepare<[string, string], { tmdb_id: number }>(
          'SELECT tmdb_id FROM movie_metadata_state WHERE video_path = ? AND media_type = ?',
        )
        .get(row.videoPath, episode ? 'episode' : 'movie')
    : undefined;
  const acceptedTmdbId = state?.tmdb_id ?? null;
  return {
    ...row,
    candidates,
    accepted: acceptedTmdbId !== null,
    acceptedTmdbId,
    mediaType: episode ? 'episode' : 'movie',
    season: episode?.season ?? null,
    episode: episode?.episode ?? null,
  };
}

/**
 * A movie folder is organized only when it follows the `Title (year)` layout,
 * the video name extends the folder name, and the video has an NFO sidecar.
 */
function isOrganizedMovieFolder(
  folderPath: string,
  videoPath: string,
  companions: string[],
): boolean {
  const folderName = folderPath.slice(folderPath.lastIndexOf('/') + 1);
  if (!/^.+ \(\d{4}\)$/.test(folderName)) return false;
  const videoName = videoPath.slice(videoPath.lastIndexOf('/') + 1);
  const stem = videoName.slice(0, videoName.lastIndexOf('.'));
  if (
    !stem
      .toLocaleLowerCase('en-US')
      .startsWith(folderName.toLocaleLowerCase('en-US'))
  ) {
    return false;
  }
  const nfoName = `${stem}.nfo`.toLocaleLowerCase('en-US');
  return companions.some(
    (path) =>
      path.slice(path.lastIndexOf('/') + 1).toLocaleLowerCase('en-US') ===
      nfoName,
  );
}

/**
 * Takes a size/mtime snapshot of each video with lstat. Symlinks and non-files are
 * rejected; a file that vanished yields null (so it is treated as missing).
 */
async function observeVideo(
  root: string,
  sourcePath: string,
  videoPaths: string[],
  videoPath: string | null = sourcePath,
  organized = false,
): Promise<ObservedFile | null> {
  const snapshots: Array<{ path: string; size: number; mtimeMs: number }> = [];
  for (const path of videoPaths.slice().sort()) {
    const segments = validateVideoPath(path);
    const absolutePath = resolve(root, ...segments);
    try {
      const info = await lstat(absolutePath);
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error(`Unsafe movie video path: ${path}`);
      }
      snapshots.push({ path, size: info.size, mtimeMs: info.mtimeMs });
    } catch (error) {
      if (isErrorCode(error, 'ENOENT')) {
        return null;
      }
      throw error;
    }
  }
  if (snapshots.length !== videoPaths.length || snapshots.length === 0) {
    return null;
  }
  return {
    sourcePath,
    videoPath,
    videoPaths,
    signature: JSON.stringify(snapshots),
    organized,
  };
}

/** Fingerprints a single video; throws if it disappeared. */
async function signatureForVideo(
  root: string,
  videoPath: string,
): Promise<string> {
  const observation = await observeVideo(root, videoPath, [videoPath]);
  if (!observation) {
    throw new Error(`Movie video disappeared while processing: ${videoPath}`);
  }
  return observation.signature;
}

/** Parses stored candidates and validates them against the shared schema. */
function parseCandidates(serialized: string): ScoredMovieCandidate[] {
  const candidates: unknown = JSON.parse(serialized);
  return ScoredMovieCandidatesSchema.parse(candidates);
}

/** Rejects empty, dot, backslash or drive-letter segments so paths stay inside the root. */
function validateVideoPath(videoPath: string): string[] {
  const segments = videoPath.split('/');
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        segment.includes('\\') ||
        /^[a-z]:/i.test(segment),
    )
  ) {
    throw new Error(`Invalid relative movie video path: ${videoPath}`);
  }
  return segments;
}

/** Type guard used to filter out idle promise slots. */
function isPromise(value: Promise<void> | undefined): value is Promise<void> {
  return value !== undefined;
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
