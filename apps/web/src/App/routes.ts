export type Route =
  | { page: 'inbox' }
  | { page: 'library' }
  | { page: 'history' }
  | { page: 'settings' }
  | { page: 'detail'; id: string; from: 'inbox' | 'library' };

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
    return { page: 'library' };
  }
  if (segments[0] === 'inbox' && segments[1]) {
    const from = new URLSearchParams(window.location.search).get('from');
    return {
      page: 'detail',
      id: segments[1],
      from: from === 'library' ? 'library' : 'inbox',
    };
  }
  return { page: 'inbox' };
};
