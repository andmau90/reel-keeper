/**
 * Pure TV episode filename parser. Recognizes SxxEyy, NxMM, dated and
 * absolute numbering and reuses the movie title parser for the show name.
 */
import { parseMovieFilename, type ParsedMovieName } from './filename-parser.js';

/** Parsed episode filename: movie-style title/year data plus episode numbering. */
export interface ParsedEpisodeName extends ParsedMovieName {
  /** Season number; 0 for specials and for date/absolute numbering. */
  season: number;
  /** Episode number; the absolute number (or 1) when no SxxEyy token exists. */
  episode: number;
  reviewReason: 'ambiguous_year' | 'missing_year' | null;
  /** True when the name continues with another episode token (e.g. S01E01E02). */
  multipleEpisodes: boolean;
  /** Which numbering scheme matched. */
  numbering: 'season_episode' | 'date' | 'absolute';
  date?: string;
  absoluteEpisode?: number;
}

const EPISODE_TOKEN =
  /(?:^|[\s._-])(?:s(\d{1,2})[\s._-]?e(\d{1,3})|(\d{1,2})x(\d{1,3}))(?=$|[\s._-]|e\d)/i;

/** Detects season/episode tokens, falling back to the show folder for bare episode names. */
export function parseEpisodeFilename(input: string): ParsedEpisodeName | null {
  const segments = input.replaceAll('\\', '/').split('/');
  const filename = segments.at(-1) ?? '';
  const match = EPISODE_TOKEN.exec(filename);
  let numbering: ParsedEpisodeName['numbering'] = 'season_episode';
  let date: string | undefined;
  let absoluteEpisode: number | undefined;
  let matchIndex = match?.index;
  if (!match) {
    const dateMatch = /\b((?:19|20)\d{2})[-_.](\d{2})[-_.](\d{2})\b/.exec(
      filename,
    );
    if (dateMatch) {
      date = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
      numbering = 'date';
      matchIndex = dateMatch.index;
    } else {
      const absoluteMatch =
        /(?:^|[\s._-])(?:episode[\s._-]*(\d{1,4})|e(\d{2,4}))(?=$|[\s._-])/i.exec(
          filename,
        );
      if (absoluteMatch) {
        absoluteEpisode = Number(absoluteMatch[1] ?? absoluteMatch[2]);
        numbering = 'absolute';
        matchIndex = absoluteMatch.index;
      }
    }
  }
  if (!match && !date && absoluteEpisode === undefined) return null;
  const season = match ? Number(match[1] ?? match[3]) : 0;
  const episode = match ? Number(match[2] ?? match[4]) : (absoluteEpisode ?? 1);
  let title = filename.slice(0, matchIndex ?? 0).replace(/[\s._-]+$/g, '');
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
  const suffix =
    match && matchIndex !== undefined
      ? filename.slice(matchIndex + match[0].length)
      : filename.slice(matchIndex ?? 0);
  return {
    ...parsed,
    extension: /\.(\w+)$/.exec(filename)?.[1]?.toLowerCase() ?? null,
    season,
    episode,
    numbering,
    ...(date ? { date } : {}),
    ...(absoluteEpisode !== undefined ? { absoluteEpisode } : {}),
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
