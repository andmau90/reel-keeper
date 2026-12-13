/** Formats a season/episode pair as `S01E02`; unknown values show as `?`. */
export const formatEpisode = (
  season: number | null,
  episode: number | null,
): string =>
  `S${String(season ?? '?').padStart(2, '0')}E${String(episode ?? '?').padStart(2, '0')}`;

/** Formats an ISO date-time using the Italian locale (medium date, short time). */
export const formatDate = (value: string): string =>
  new Intl.DateTimeFormat('it-IT', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
