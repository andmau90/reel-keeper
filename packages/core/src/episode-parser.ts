import { parseMovieFilename, type ParsedMovieName } from './filename-parser.js';

export interface ParsedEpisodeName extends ParsedMovieName {
  season: number;
  episode: number;
  reviewReason: 'ambiguous_year' | 'missing_year' | null;
  multipleEpisodes: boolean;
}

const EPISODE_TOKEN =
  /(?:^|[\s._-])(?:s(\d{1,2})e(\d{1,3})|(\d{1,2})x(\d{1,3}))(?=$|[\s._-]|e\d)/i;

/** Detects season/episode tokens, falling back to the show folder for bare episode names. */
export function parseEpisodeFilename(input: string): ParsedEpisodeName | null {
  const segments = input.replaceAll('\\', '/').split('/');
  const filename = segments.at(-1) ?? '';
  const match = EPISODE_TOKEN.exec(filename);
  if (!match) return null;
  const season = Number(match[1] ?? match[3]);
  const episode = Number(match[2] ?? match[4]);
  let title = filename.slice(0, match.index).replace(/[\s._-]+$/g, '');
  if (!title) {
    const parents = segments
      .slice(0, -1)
      .filter(
        (segment) => !/^(?:season|stagione|s)[\s._-]*\d+$/i.test(segment),
      );
    title = parents.at(-1) ?? '';
  }
  const parsed = parseMovieFilename(title) ?? {
    title: '',
    year: null,
    extension: null,
    reviewReason: 'missing_year' as const,
  };
  const suffix = filename.slice(match.index + match[0].length);
  return {
    ...parsed,
    extension: /\.(\w+)$/.exec(filename)?.[1]?.toLowerCase() ?? null,
    season,
    episode,
    multipleEpisodes:
      /^(?:e\d|[\s._-]+(?:e\d|s\d+e\d|\d+x\d)|-\d{1,3}(?=$|[\s._-]))/i.test(
        suffix,
      ),
  };
}

/** Formats the canonical Kodi season/episode identifier, including season-zero specials. */
export function episodeCode(season: number, episode: number): string {
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}
