/**
 * Pure lookup over a library scan: which files already occupy a planned
 * episode destination. Used to build replacement previews; does no I/O.
 */
import { extname } from 'node:path';
import type { LibraryScanResult } from './library-scanner.js';

/**
 * Finds the video and linked files that already occupy an episode destination.
 *
 * Linked files share the destination stem followed by a dot extension or a
 * known artwork suffix, matching the placement planner's companion rule. A
 * video with a different extension (for example `.mp4` for a `.mkv` upgrade)
 * is included so that replacing leaves a single copy of the episode.
 *
 * @param scan Current library scan.
 * @param destinationVideoPath Planned episode video path.
 * @returns The occupying video paths (first) and every linked file path.
 */
export function episodeDestinationFiles(
  scan: LibraryScanResult,
  destinationVideoPath: string,
): { videoPaths: string[]; files: string[] } {
  const stem = destinationVideoPath
    .slice(
      0,
      destinationVideoPath.length - extname(destinationVideoPath).length,
    )
    .toLowerCase();
  const videos = new Set<string>();
  const others = new Set<string>();
  for (const entry of scan.entries) {
    if (entry.kind === 'loose_file') videos.add(entry.sourcePath);
    else for (const path of entry.videoPaths) videos.add(path);
    for (const path of entry.companions) others.add(path);
  }
  const linked = (path: string) => {
    const lower = path.toLowerCase();
    return (
      lower.startsWith(stem) &&
      /^(?:\.|-(?:thumb|poster|fanart|clearlogo)\.)/.test(
        lower.slice(stem.length),
      )
    );
  };
  const videoPaths = [...videos].filter(linked);
  const files = [
    ...videoPaths,
    ...[...others].filter((path) => linked(path) && !videos.has(path)),
  ];
  return { videoPaths, files };
}
