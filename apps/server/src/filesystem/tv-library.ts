/**
 * Builds the TV view of a library scan: episodes grouped into series and
 * seasons using inbox state, accepted TMDB matches and episode NFO titles.
 */
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parseEpisodeFilename } from '@reelkeeper/core';
import type { ApiLibrarySeries } from '@reelkeeper/shared';
import type { SqliteDatabase } from '../db/connection.js';
import { listInboxItems } from './library-watcher.js';
import {
  linkedCompanionsForVideo,
  type LibraryScanResult,
} from './library-scanner.js';
import { resolveSafeLibraryPath } from './library-paths.js';
import { readKodiNfo } from '../kodi-nfo.js';

/** Groups independently tracked episodes into series and numerically sorted seasons. */
export async function listLibrarySeries(
  root: string,
  database: SqliteDatabase,
  scan: LibraryScanResult,
): Promise<ApiLibrarySeries[]> {
  const inbox = new Map(
    listInboxItems(database).map((item) => [item.videoPath, item]),
  );
  const groups = new Map<string, ApiLibrarySeries>();
  const paths = scan.entries.flatMap((entry) =>
    entry.kind === 'loose_file' ? [entry.sourcePath] : entry.videoPaths,
  );
  const companionsByVideo = new Map<string, string[]>();
  for (const entry of scan.entries) {
    const videoPaths =
      entry.kind === 'loose_file' ? [entry.sourcePath] : entry.videoPaths;
    for (const path of videoPaths) {
      companionsByVideo.set(
        path,
        linkedCompanionsForVideo(entry.companions, path),
      );
    }
  }
  for (const path of paths) {
    const parsed = parseEpisodeFilename(path);
    if (!parsed) continue;
    const item = inbox.get(path);
    const accepted = item?.candidates.find(
      (result) => result.candidate.id === item.acceptedTmdbId,
    )?.candidate;
    const best = item?.candidates[0];
    // A series is named by the accepted match, else by the top candidate only when
    // it clears the automatic-acceptance bar (score > 90, not an ambiguous series);
    // otherwise by the parsed filename.
    const selected =
      accepted ??
      (best && best.score > 90 && item?.reviewReason !== 'ambiguous_series'
        ? best.candidate
        : undefined);
    const title = selected?.title || parsed.title || 'Serie non identificata';
    const year = selected?.year ?? parsed.year;
    const key = `${title.toLocaleLowerCase('it-IT')}:${year ?? ''}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, title, year, posterUrl: null, seasons: [] };
      groups.set(key, group);
    }
    if (!group.posterUrl && path.includes('/')) {
      const folder = path.split('/')[0]!;
      const poster = `${folder}/poster.jpg`;
      if (scan.existingPaths.includes(poster)) {
        group.posterUrl = `/api/library/artwork?folderPath=${encodeURIComponent(folder)}&name=poster.jpg`;
      }
    }
    let season = group.seasons.find((entry) => entry.season === parsed.season);
    if (!season) {
      season = { season: parsed.season, episodes: [] };
      group.seasons.push(season);
    }
    let episodeTitle: string | null = null;
    const nfo = `${path.slice(0, -extname(path).length)}.nfo`;
    if (scan.existingPaths.includes(nfo)) {
      const document = readKodiNfo(
        await readFile(await resolveSafeLibraryPath(root, nfo), 'utf8'),
      );
      episodeTitle = document.metadata.title || null;
    }
    season.episodes.push({
      episode: parsed.episode,
      videoPath: path,
      companions: companionsByVideo.get(path) ?? [],
      inboxItemId: item?.id ?? null,
      accepted: item?.accepted ?? false,
      title: episodeTitle,
    });
  }
  for (const group of groups.values()) {
    group.seasons.sort((left, right) => left.season - right.season);
    for (const season of group.seasons) {
      season.episodes.sort(
        (left, right) =>
          left.episode - right.episode ||
          left.videoPath.localeCompare(right.videoPath),
      );
    }
  }
  return [...groups.values()].sort((left, right) =>
    left.title.localeCompare(right.title),
  );
}
