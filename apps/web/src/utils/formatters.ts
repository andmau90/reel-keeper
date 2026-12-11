export const formatEpisode = (
  season: number | null,
  episode: number | null,
): string =>
  `S${String(season ?? '?').padStart(2, '0')}E${String(episode ?? '?').padStart(2, '0')}`;

export const formatDate = (value: string): string =>
  new Intl.DateTimeFormat('it-IT', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
