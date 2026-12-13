/**
 * Pure dry-run planner for placing one TV episode as
 * Series (Year)/Season NN/Series (Year) - SxxEyy.ext. It only computes
 * operations and review reasons; applying them is the server's job.
 */
import { episodeCode } from './episode-parser.js';
import {
  formatMovieFolderName,
  type MovieMovePlan,
  type PlannedFileOperation,
} from './move-planner.js';

/** Plans one episode independently, reusing series folders without moving sibling videos. */
export function planEpisodeMove(input: {
  sourcePath: string;
  companions: string[];
  existingPaths: string[];
  title: string;
  year: number | null;
  season: number;
  episode: number;
}): MovieMovePlan & {
  videoPath: string;
  seriesFolder: string;
  seasonFolder: string;
} {
  // Reuse existing folders case-insensitively so a differently-cased series or
  // season folder is not duplicated.
  let seriesFolder =
    input.year === null
      ? ''
      : (formatMovieFolderName(input.title, input.year) ?? '');
  seriesFolder =
    input.existingPaths.find(
      (path) => path.toLowerCase() === seriesFolder.toLowerCase(),
    ) ?? seriesFolder;
  const desiredSeason = `${seriesFolder}/Season ${String(input.season).padStart(2, '0')}`;
  const seasonFolder =
    input.existingPaths.find(
      (path) => path.toLowerCase() === desiredSeason.toLowerCase(),
    ) ?? desiredSeason;
  const stem = `${seriesFolder} - ${episodeCode(input.season, input.episode)}`;
  const extension = /\.[^.\\/]+$/.exec(input.sourcePath)?.[0] ?? '';
  const videoPath = `${seasonFolder}/${stem}${extension}`;
  const result = (
    status: MovieMovePlan['status'],
    reviewReason: MovieMovePlan['reviewReason'],
    operations: PlannedFileOperation[] = [],
  ) => ({
    status,
    reviewReason,
    operations,
    requiresApproval: status === 'ready',
    videoPath,
    seriesFolder,
    seasonFolder,
  });
  if (!seriesFolder)
    return result(
      'review',
      input.year === null ? 'missing_year' : 'invalid_title',
    );
  if (
    !Number.isInteger(input.season) ||
    input.season < 0 ||
    input.season > 99 ||
    !Number.isInteger(input.episode) ||
    input.episode < 1 ||
    input.episode > 999 ||
    !extension ||
    ![
      input.sourcePath,
      ...input.companions,
      ...input.existingPaths,
      videoPath,
    ].every(validPath)
  ) {
    return result('review', 'invalid_path');
  }
  // Plans are relative to the library root; any invalid segment, season outside
  // 0-99 or episode outside 1-999 is sent to manual review.
  const occupied = new Set(
    input.existingPaths.map((path) => path.toLowerCase()),
  );
  const operations: PlannedFileOperation[] = [];
  for (const folder of [seriesFolder, seasonFolder]) {
    if (!occupied.has(folder.toLowerCase()))
      operations.push({ type: 'mkdir', to: folder });
  }
  const sourceStem = input.sourcePath.slice(0, -extension.length);
  const targets = [{ from: input.sourcePath, to: videoPath }];
  for (const companion of input.companions) {
    if (
      !companion.toLowerCase().startsWith(sourceStem.toLowerCase()) ||
      !/^(?:\.|-(?:thumb|poster|fanart|clearlogo)\.)/i.test(
        companion.slice(sourceStem.length),
      )
    ) {
      return result('review', 'unmatched_companion');
    }
    targets.push({
      from: companion,
      to: `${seasonFolder}/${stem}${companion.slice(sourceStem.length)}`,
    });
  }
  // A destination already occupied by a different file, or targeted twice, is a
  // collision; moving a file onto its own path (case-insensitively) is allowed.
  const destinations = new Set<string>();
  for (const { from, to } of targets) {
    const lower = to.toLowerCase();
    if (
      destinations.has(lower) ||
      (occupied.has(lower) && from.toLowerCase() !== lower)
    ) {
      return result('review', 'destination_exists');
    }
    destinations.add(lower);
    if (from !== to)
      operations.push({
        type: 'move',
        from,
        to,
        ...(from.toLowerCase() === lower
          ? { requiresIntermediateRename: true }
          : {}),
      });
  }
  return result(operations.length ? 'ready' : 'no_op', null, operations);
}

/** Accepts only relative, forward-slash paths free of ./.. and Windows-invalid characters. */
function validPath(path: string): boolean {
  return (
    path.length > 0 &&
    !path.includes('\\') &&
    path
      .split('/')
      .every(
        (part) =>
          part.length > 0 &&
          part !== '.' &&
          part !== '..' &&
          !/[<>:"|?*]/.test(part) &&
          !Array.from(part).some((character) => character.charCodeAt(0) < 32),
      )
  );
}
