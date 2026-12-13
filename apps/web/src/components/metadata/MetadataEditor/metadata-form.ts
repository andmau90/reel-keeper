import type {
  MovieMetadataEditValues,
  MovieMetadataValues,
} from '@reelkeeper/shared';

import type { MetadataFormState } from '../types';

/** Converts API metadata into editable form strings (one entry per line for lists, `name | character` for cast). */
export const metadataToForm = (
  metadata: MovieMetadataValues,
): MetadataFormState => ({
  title: metadata.title,
  originalTitle: metadata.originalTitle,
  year: metadata.year?.toString() ?? '',
  releaseDate: metadata.releaseDate ?? '',
  plot: metadata.plot,
  tagline: metadata.tagline,
  runtime: metadata.runtime?.toString() ?? '',
  genres: metadata.genres.join('\n'),
  studios: metadata.studios.join('\n'),
  directors: metadata.directors.join('\n'),
  actors: metadata.actors
    .map((actor) => `${actor.name} | ${actor.character}`)
    .join('\n'),
});

/** Parses an optional integer; blank gives `null`, non-integers throw an Italian error naming `label`. */
const parseOptionalInteger = (value: string, label: string): number | null => {
  if (!value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${label} deve essere un numero intero.`);
  }
  return parsed;
};

/** Splits text into trimmed, non-empty lines. */
const parseLines = (value: string): string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/** Parses `name | character` lines; a line without `|` has an empty character. */
const parseActors = (
  value: string,
): Array<{ name: string; character: string }> =>
  parseLines(value).map((line) => {
    const separator = line.indexOf('|');
    return separator < 0
      ? { name: line.trim(), character: '' }
      : {
          name: line.slice(0, separator).trim(),
          character: line.slice(separator + 1).trim(),
        };
  });

const sameValues = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((value, i) => value === right[i]);

/**
 * Builds a partial edit containing only fields that differ from `current`, so
 * untouched fields are never sent. Throws an Italian error for an invalid year
 * or a non-positive runtime.
 */
export const buildMetadataEdits = (
  form: MetadataFormState,
  current: MovieMetadataValues,
): MovieMetadataEditValues => {
  const edits: MovieMetadataEditValues = {};
  if (form.title !== current.title) edits.title = form.title;
  if (form.originalTitle !== current.originalTitle) {
    edits.originalTitle = form.originalTitle;
  }
  const year = parseOptionalInteger(form.year, 'Anno');
  if (year !== current.year) edits.year = year;
  const releaseDate = form.releaseDate.trim() || null;
  if (releaseDate !== current.releaseDate) edits.releaseDate = releaseDate;
  if (form.plot !== current.plot) edits.plot = form.plot;
  if (form.tagline !== current.tagline) edits.tagline = form.tagline;
  const runtime = parseOptionalInteger(form.runtime, 'Durata');
  if (runtime !== current.runtime) {
    if (runtime !== null && runtime <= 0) {
      throw new Error('La durata deve essere un numero positivo.');
    }
    edits.runtime = runtime;
  }
  const genres = parseLines(form.genres);
  if (!sameValues(genres, current.genres)) edits.genres = genres;
  const studios = parseLines(form.studios);
  if (!sameValues(studios, current.studios)) edits.studios = studios;
  const directors = parseLines(form.directors);
  if (!sameValues(directors, current.directors)) edits.directors = directors;
  const actors = parseActors(form.actors);
  if (JSON.stringify(actors) !== JSON.stringify(current.actors)) {
    edits.actors = actors;
  }
  return edits;
};
