/**
 * Pure dry-run planner for the flat movie layout Title (Year)/Title (Year).ext.
 * Returns ordered operations or a review reason and never touches the
 * filesystem; all paths are relative to the library root.
 */
import type { MoviePlacementInput } from '@reelkeeper/shared';

/**
 * Describes one filesystem operation in a dry-run placement plan.
 */
export interface PlannedFileOperation {
  /** Operation to perform. */
  type: 'mkdir' | 'move' | 'rename';
  /** Source path, omitted for directory creation. */
  from?: string;
  /** Destination path relative to the movie-library root. */
  to: string;
  /** Whether a temporary intermediate name is needed for a case-only rename. */
  requiresIntermediateRename?: boolean;
}

/**
 * Explains why a placement could not be planned safely.
 */
export type MovePlanReviewReason =
  | 'ambiguous_layout'
  | 'destination_exists'
  | 'invalid_path'
  | 'invalid_title'
  | 'missing_year'
  | 'multiple_videos'
  | 'unmatched_companion';

/**
 * Contains filesystem operations or a review reason for one movie.
 */
export interface MovieMovePlan {
  /** Whether the input is actionable, already correct, or needs review. */
  status: 'ready' | 'no_op' | 'review';
  /** Set when status is review. */
  reviewReason: MovePlanReviewReason | null;
  /** True when a person must approve the planned filesystem changes. */
  requiresApproval: boolean;
  /** Ordered operations; directory moves precede child-file renames. */
  operations: PlannedFileOperation[];
}

/**
 * Plans a safe, flat-library placement without touching the filesystem.
 *
 * Loose files are moved into a new movie folder. Existing folders are renamed
 * only when they contain exactly one video. Every actionable plan requires
 * approval, and ambiguous inputs or collisions produce no operations.
 *
 * @param input Validated movie placement data.
 * @returns An ordered dry-run plan or a reason for manual review.
 */
export function planMove(input: MoviePlacementInput): MovieMovePlan {
  if (input.movie.year === null) {
    return reviewPlan('missing_year');
  }

  const folderName = formatMovieFolderName(input.movie.title, input.movie.year);
  if (!folderName) {
    return reviewPlan('invalid_title');
  }

  const existingPaths = normalizePathList(input.existingPaths ?? []);
  if (!existingPaths) {
    return reviewPlan('invalid_path');
  }

  if (input.kind === 'loose_file') {
    const sourcePath = normalizeRelativePath(input.sourcePath);
    if (!sourcePath) {
      return reviewPlan('invalid_path');
    }

    if (sourcePath.includes('/')) {
      return reviewPlan('ambiguous_layout');
    }

    const companions = normalizePathList(input.companions ?? []);
    if (!companions) {
      return reviewPlan('invalid_path');
    }

    return planLooseFile(sourcePath, companions, folderName, existingPaths);
  }

  const folderPath = normalizeRelativePath(input.folderPath);
  const videoPaths = normalizePathList(input.videoPaths);
  const companions = normalizePathList(input.companions ?? []);

  if (!folderPath || !videoPaths || !companions) {
    return reviewPlan('invalid_path');
  }

  if (folderPath.includes('/')) {
    return reviewPlan('ambiguous_layout');
  }

  if (videoPaths.length !== 1) {
    return reviewPlan('multiple_videos');
  }

  return planExistingFolder(
    folderPath,
    videoPaths[0] ?? '',
    companions,
    folderName,
    existingPaths,
  );
}

/**
 * Creates the standard folder name and replaces Windows/SMB-invalid characters.
 *
 * @param title Matched movie title.
 * @param year Matched movie release year.
 * @returns A sanitized folder name, or null when the title has no usable text.
 */
export function formatMovieFolderName(
  title: string,
  year: number,
): string | null {
  const safeTitle = title
    .replace(/:/g, ' -')
    .replace(/[<>"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();

  return safeTitle ? `${safeTitle} (${year})` : null;
}

/**
 * Preserves explicit resolution and audio labels from the original filename.
 */
export function formatMovieVideoName(
  folderName: string,
  sourceName: string,
): string {
  const stem = removeExtension(basename(sourceName));
  const resolution = stem.match(
    /(?:^|[\s._()[\]-])(480p|576p|720p|1080p|1440p|2160p|4320p|4k|8k)(?=$|[\s._()[\]-])/i,
  )?.[1];
  const audio = stem.match(
    /(?:^|[\s._()[\]-])(eac3|ac3|aac|mp3|dts)(?=$|[\s._()[\]-])/i,
  )?.[1];
  const labels = [resolution?.toLowerCase(), audio?.toUpperCase()].filter(
    (label): label is string => Boolean(label),
  );
  return `${folderName}${labels.length ? ` ${labels.join(' ')}` : ''}${getExtension(sourceName)}`;
}

/** Moves a root-level video and its companions into a new folder named after the match. */
function planLooseFile(
  sourcePath: string,
  companions: string[],
  folderName: string,
  existingPaths: string[],
): MovieMovePlan {
  const sourceName = basename(sourcePath);
  const sourceStem = removeExtension(sourceName);
  const videoName = formatMovieVideoName(folderName, sourceName);
  const targetStem = removeExtension(videoName);
  const targetFolder = folderName;
  const targetVideoPath = `${targetFolder}/${videoName}`;
  const operations: PlannedFileOperation[] = [
    { type: 'mkdir', to: targetFolder },
    { type: 'move', from: sourcePath, to: targetVideoPath },
  ];

  const companionTargets = planCompanionTargets(
    companions,
    sourcePath,
    sourceStem,
    targetFolder,
    targetStem,
  );
  if (!companionTargets) {
    return reviewPlan('unmatched_companion');
  }

  operations.push(
    ...companionTargets.map(({ from, to }) => ({
      type: 'move' as const,
      from,
      to,
    })),
  );

  const sourcePaths = [sourcePath, ...companions];
  if (hasDestinationCollision(operations, existingPaths, sourcePaths)) {
    return reviewPlan('destination_exists');
  }

  return readyPlan(operations);
}

/**
 * Renames an existing single-video folder, its video and linked companions.
 * Folder artwork (poster/fanart) keeps its name. Companion renames use post-folder-rename paths.
 */
function planExistingFolder(
  folderPath: string,
  videoPath: string,
  companions: string[],
  targetFolder: string,
  existingPaths: string[],
): MovieMovePlan {
  const folderSegments = videoPath.split('/');
  if (folderSegments.length !== 2 || folderSegments[0] !== folderPath) {
    return reviewPlan('ambiguous_layout');
  }

  const videoName = folderSegments[1] ?? '';
  const sourceStem = removeExtension(videoName);
  const targetVideoName = formatMovieVideoName(targetFolder, videoName);
  const targetStem = removeExtension(targetVideoName);
  const folderMoves = folderPath !== targetFolder;
  const operations: PlannedFileOperation[] = [];

  if (folderMoves) {
    operations.push({
      type: 'rename',
      from: folderPath,
      to: targetFolder,
      ...(isCaseOnlyRename(folderPath, targetFolder)
        ? { requiresIntermediateRename: true }
        : {}),
    });
  }

  const postFolderVideoPath = `${targetFolder}/${videoName}`;
  const targetVideoPath = `${targetFolder}/${targetVideoName}`;
  if (postFolderVideoPath !== targetVideoPath) {
    operations.push({
      type: 'rename',
      from: postFolderVideoPath,
      to: targetVideoPath,
      ...(isCaseOnlyRename(postFolderVideoPath, targetVideoPath)
        ? { requiresIntermediateRename: true }
        : {}),
    });
  }

  const linkedCompanions = companions.filter(
    (companion) => !isFolderArtwork(basename(companion)),
  );
  const companionTargets = planCompanionTargets(
    linkedCompanions,
    videoPath,
    sourceStem,
    targetFolder,
    targetStem,
  );
  if (!companionTargets) {
    return reviewPlan('unmatched_companion');
  }

  operations.push(
    ...companionTargets.flatMap(({ from, to }) => {
      const postFolderFrom = `${targetFolder}/${basename(from)}`;
      const postFolderTo = `${targetFolder}/${basename(to)}`;
      if (postFolderFrom === postFolderTo) {
        return [];
      }

      return [
        {
          type: 'rename' as const,
          from: postFolderFrom,
          to: postFolderTo,
          ...(isCaseOnlyRename(postFolderFrom, postFolderTo)
            ? { requiresIntermediateRename: true }
            : {}),
        },
      ];
    }),
  );

  const sourcePaths = [folderPath, videoPath, ...companions];
  if (hasDestinationCollision(operations, existingPaths, sourcePaths)) {
    return reviewPlan('destination_exists');
  }

  return operations.length > 0 ? readyPlan(operations) : noOpPlan();
}

function isFolderArtwork(filename: string): boolean {
  return /^(?:poster|fanart)\.(?:jpe?g|png|webp)$/i.test(filename);
}

/**
 * Maps each companion to the new video base name. Returns null when a companion
 * is in another directory or does not share the video stem with a known suffix.
 */
function planCompanionTargets(
  companions: string[],
  videoPath: string,
  videoStem: string,
  targetFolder: string,
  targetVideoBase: string,
): Array<{ from: string; to: string }> | null {
  const videoDirectory = parentPath(videoPath);
  const videoStemLower = videoStem.toLocaleLowerCase('en-US');
  const targetBase = targetVideoBase;
  const result: Array<{ from: string; to: string }> = [];

  for (const companion of companions) {
    if (parentPath(companion) !== videoDirectory) {
      return null;
    }

    const companionName = basename(companion);
    const companionLower = companionName.toLocaleLowerCase('en-US');
    const suffix = companionName.slice(videoStem.length);
    if (
      !companionLower.startsWith(videoStemLower) ||
      !/^(?:\..+|-(?:thumb|poster|fanart|clearlogo)\..+)$/i.test(suffix)
    ) {
      return null;
    }

    result.push({
      from: companion,
      to: `${targetFolder}/${targetBase}${suffix}`,
    });
  }

  return result;
}

/** Case-insensitive check against existing paths (except the plan's own sources) and duplicate targets. */
function hasDestinationCollision(
  operations: PlannedFileOperation[],
  existingPaths: string[],
  sourcePaths: string[],
): boolean {
  const existing = new Set(existingPaths.map(normalizeCase));
  const sources = new Set(sourcePaths.map(normalizeCase));
  const plannedDestinations = new Set<string>();

  for (const operation of operations) {
    const destination = normalizeCase(operation.to);
    if (
      (existing.has(destination) && !sources.has(destination)) ||
      plannedDestinations.has(destination)
    ) {
      return true;
    }

    plannedDestinations.add(destination);
  }

  return false;
}

function normalizePathList(paths: string[]): string[] | null {
  const result: string[] = [];
  for (const path of paths) {
    const normalized = normalizeRelativePath(path);
    if (!normalized) {
      return null;
    }
    result.push(normalized);
  }
  return result;
}

/** Rejects absolute, drive-lettered and empty/./.. segments so plans cannot escape the root. */
function normalizeRelativePath(path: string): string | null {
  const normalized = path.replaceAll('\\', '/');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-z]:/i.test(normalized)
  ) {
    return null;
  }

  const segments = normalized.split('/');
  if (
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    return null;
  }

  return segments.join('/');
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function parentPath(path: string): string {
  const separator = path.lastIndexOf('/');
  return separator === -1 ? '' : path.slice(0, separator);
}

function getExtension(filename: string): string {
  const index = filename.lastIndexOf('.');
  return index > 0 ? filename.slice(index) : '';
}

function removeExtension(filename: string): string {
  return filename.slice(0, filename.length - getExtension(filename).length);
}

function normalizeCase(path: string): string {
  return path.toLocaleLowerCase('en-US');
}

/** Case-only renames need an intermediate name on case-insensitive filesystems. */
function isCaseOnlyRename(from: string, to: string): boolean {
  return from !== to && normalizeCase(from) === normalizeCase(to);
}

function readyPlan(operations: PlannedFileOperation[]): MovieMovePlan {
  return {
    status: 'ready',
    reviewReason: null,
    requiresApproval: true,
    operations,
  };
}

function noOpPlan(): MovieMovePlan {
  return {
    status: 'no_op',
    reviewReason: null,
    requiresApproval: false,
    operations: [],
  };
}

function reviewPlan(reason: MovePlanReviewReason): MovieMovePlan {
  return {
    status: 'review',
    reviewReason: reason,
    requiresApproval: false,
    operations: [],
  };
}
