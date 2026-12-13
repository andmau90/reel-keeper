/**
 * Read-side helpers that shape watcher and library data for the API: inbox
 * row mapping, NFO summaries and missing-companion detection. Read-only.
 */
import { lstat, readFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { ApiInboxItemSchema } from '@reelkeeper/shared';
import type { InboxItem } from './filesystem/library-watcher.js';
import { readKodiNfo } from './kodi-nfo.js';

/** Validates a watcher inbox row against the shared API contract. */
export function toApiInboxItem(item: InboxItem) {
  return ApiInboxItemSchema.parse({
    id: item.id,
    sourcePath: item.sourcePath,
    videoPath: item.videoPath,
    status: item.status,
    accepted: item.accepted,
    acceptedTmdbId: item.acceptedTmdbId,
    mediaType: item.mediaType ?? 'movie',
    season: item.season ?? null,
    episode: item.episode ?? null,
    parsedTitle: item.parsedTitle,
    parsedYear: item.parsedYear,
    candidates: item.candidates,
    reviewReason: item.reviewReason,
    errorMessage: item.errorMessage,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    lastSeenAt: item.lastSeenAt,
  });
}

/**
 * Reads title/plot/year from an NFO. A missing file yields null; symlinks and
 * non-files are ignored so a link can never expose data from outside the library.
 * Other errors propagate.
 */
async function readNfoSummary(
  nfoPath: string,
): Promise<{ title: string; plot: string; year: number | null } | null> {
  try {
    const info = await lstat(nfoPath);
    if (info.isSymbolicLink() || !info.isFile()) {
      return null;
    }
    const document = readKodiNfo(await readFile(nfoPath, 'utf8'));
    return {
      title: document.metadata.title,
      plot: document.metadata.plot,
      year: document.metadata.year,
    };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

/** Reads the NFO summary that sits next to a library video. */
export async function readVideoNfoSummary(
  libraryRoot: string,
  videoPath: string,
): Promise<{ title: string; plot: string; year: number | null } | null> {
  const stem = videoPath.slice(0, videoPath.length - extname(videoPath).length);
  return readNfoSummary(resolve(libraryRoot, `${stem}.nfo`));
}

/** Reads the NFO summary of a movie folder that contains exactly one video. */
export async function readLibraryMetadata(
  libraryRoot: string,
  folderPath: string,
  videoPaths: string[],
): Promise<{ title: string; plot: string } | null> {
  if (videoPaths.length !== 1) {
    return null;
  }
  const videoName = basename(videoPaths[0] ?? '');
  if (!videoName) {
    return null;
  }
  const stem = videoName.slice(
    0,
    videoName.length - (extname(videoName).length || 0),
  );
  return readNfoSummary(resolve(libraryRoot, folderPath, `${stem}.nfo`));
}

/** Reads the NFO summary of a loose root video. */
export async function readLooseLibraryMetadata(
  libraryRoot: string,
  videoPath: string,
): Promise<{ title: string; plot: string } | null> {
  const stem = videoPath.slice(
    0,
    videoPath.length - (extname(videoPath).length || 0),
  );
  return readNfoSummary(resolve(libraryRoot, `${stem}.nfo`));
}

/** Escapes text for literal use inside a regular expression. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Lists the NFO and artwork files missing from a movie's companions. */
export function missingMovieFiles(
  companions: string[],
  videoPath: string,
): Array<'NFO' | 'Poster' | 'Fanart'> {
  const videoName = basename(videoPath);
  const stem = videoName.slice(0, videoName.length - extname(videoName).length);
  const filenames = new Set(
    companions.map((path) => basename(path).toLocaleLowerCase('en-US')),
  );
  const artworkExtensions = ['jpg', 'jpeg', 'png', 'webp'];
  const hasArtwork = (names: string[]) =>
    names.some((name) =>
      artworkExtensions.some((extension) =>
        filenames.has(`${name.toLocaleLowerCase('en-US')}.${extension}`),
      ),
    );
  const missing: Array<'NFO' | 'Poster' | 'Fanart'> = [];

  if (!filenames.has(`${stem}.nfo`.toLocaleLowerCase('en-US'))) {
    missing.push('NFO');
  }
  if (!hasArtwork(['poster', `${stem}-poster`])) {
    missing.push('Poster');
  }
  if (!hasArtwork(['fanart', `${stem}-fanart`])) {
    missing.push('Fanart');
  }
  return missing;
}
