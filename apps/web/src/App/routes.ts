/**
 * Client-side route. For `detail`, `from` records the originating list so the
 * back link and sidebar highlight return to the right place.
 */
export type Route =
  | { page: 'inbox' }
  | { page: 'library'; category: 'movies' | 'tv' }
  | { page: 'history' }
  | { page: 'settings' }
  | {
      page: 'detail';
      id: string;
      from: 'inbox' | 'library-movies' | 'library-tv';
    };

/**
 * Parses the current `window.location` into a {@link Route}.
 * Unknown paths fall back to the inbox; legacy `library` and `tv` aliases are accepted.
 */
export const readRoute = (): Route => {
  const segments = window.location.pathname
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent);
  if (segments[0] === 'settings') {
    return { page: 'settings' };
  }
  if (segments[0] === 'history') {
    return { page: 'history' };
  }
  if (segments[0] === 'library') {
    const category =
      segments[1] === 'serie-tv' || segments[1] === 'tv' ? 'tv' : 'movies';
    return { page: 'library', category };
  }
  if (segments[0] === 'inbox' && segments[1]) {
    const from = new URLSearchParams(window.location.search).get('from');
    return {
      page: 'detail',
      id: segments[1],
      from:
        from === 'library-tv'
          ? 'library-tv'
          : from === 'library-movies' || from === 'library'
            ? 'library-movies'
            : 'inbox',
    };
  }
  return { page: 'inbox' };
};
