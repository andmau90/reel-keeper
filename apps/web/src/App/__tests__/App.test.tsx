// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { Mock } from 'vitest';
import {
  act,
  fireEvent,
  render as renderUI,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type {
  ApiHistoryBatch,
  ApiInboxItem,
  ApiLibraryFolder,
  ApiLibrarySeries,
  ApiMovieMetadataResponse,
  ApiReplacementPreview,
  ApiSettingsResponse,
  ApiVideoFileInfo,
} from '@reelkeeper/shared';
import { App } from '../App.js';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../../design-system/theme/ThemeProvider/ThemeProvider';
import { createStorage } from '../../test-utils/createStorage';
import { mockDialog } from '../../test-utils/mockDialog';

const render = (ui: ReactElement) => renderUI(ui, { wrapper: ThemeProvider });

const itemId = '54e6accf-93f0-4775-ac6d-2a840c79aa31';
const inboxItem: ApiInboxItem = {
  id: itemId,
  sourcePath: 'Amber Coast (2004)/Amber.Coast.2004.mkv',
  videoPath: 'Amber Coast (2004)/Amber.Coast.2004.mkv',
  status: 'candidates_found',
  accepted: false,
  acceptedTmdbId: null,
  mediaType: 'movie',
  season: null,
  episode: null,
  parsedTitle: 'Amber Coast',
  parsedYear: 2004,
  candidates: [
    {
      candidate: { id: 33, title: 'Amber Coast', year: 2004 },
      titleScore: 100,
      score: 100,
      yearMatch: 'exact',
    },
  ],
  reviewReason: null,
  errorMessage: null,
  createdAt: '2025-01-01T10:00:00.000Z',
  updatedAt: '2025-01-01T10:00:00.000Z',
  lastSeenAt: '2025-01-01T10:00:00.000Z',
};

const libraryFolder: ApiLibraryFolder = {
  folderPath: 'Amber Coast (2004)',
  videoPaths: [inboxItem.sourcePath],
  companions: ['Amber Coast (2004)/Amber.Coast.2004.nfo'],
  organized: false,
  missingFiles: [],
  inboxItemId: itemId,
};

const movieMetadata: ApiMovieMetadataResponse = {
  tmdbId: 33,
  lockedFields: [],
  metadata: {
    title: 'Amber Coast',
    originalTitle: 'Amber Coast',
    year: 2004,
    releaseDate: '2004-04-03',
    plot: 'A story.',
    tagline: '',
    runtime: 108,
    genres: ['Drama'],
    studios: ['Studio'],
    directors: ['A Director'],
    actors: [{ name: 'Actor One', character: 'Lead' }],
  },
};

const videoFileInfo = (path: string, sizeBytes: number): ApiVideoFileInfo => ({
  path,
  fileName: path.split('/').pop() ?? path,
  sizeBytes,
  modifiedAt: '2025-01-01T10:00:00.000Z',
  container: 'Matroska',
  analysis: 'complete',
  durationSeconds: 6120,
  bitrateKbps: 8400,
  video: { codec: 'H.264', width: 1920, height: 1080, frameRate: 23.976 },
  audioTracks: [
    { codec: 'AAC', channels: 6, sampleRate: 48000, language: 'ita' },
  ],
  subtitleTracks: [{ codec: 'SubRip', language: 'eng' }],
});

const replacementPreview: ApiReplacementPreview = {
  mediaType: 'movie',
  existing: {
    videoPath: 'Amber Coast (2004)/Amber Coast (2004).mkv',
    title: 'Amber Coast',
    year: 2004,
    plot: null,
    posterUrl: null,
    linkedFiles: ['Amber Coast (2004)/Amber Coast (2004).mkv'],
    file: videoFileInfo(
      'Amber Coast (2004)/Amber Coast (2004).mkv',
      4_000_000_000,
    ),
  },
  incoming: {
    videoPath: inboxItem.sourcePath,
    title: 'Amber Coast',
    year: 2004,
    plot: null,
    posterUrl: null,
    linkedFiles: [inboxItem.sourcePath],
    file: {
      ...videoFileInfo(inboxItem.sourcePath, 6_000_000_000),
      bitrateKbps: 12000,
    },
  },
};

const mockApi = (
  rematchResponse: ApiInboxItem = inboxItem,
  historyBatches: ApiHistoryBatch[] = [],
  series: ApiLibrarySeries[] = [],
  initialItem: ApiInboxItem = inboxItem,
  settingsOverride: Partial<ApiSettingsResponse> = {},
  movieDeletionEnabled = false,
): Mock<
  (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
> => {
  let companionPaths = [...libraryFolder.companions];
  let movieDeleted = false;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/settings') {
        if (init?.method === 'PUT') {
          const submitted = JSON.parse(String(init.body)) as {
            libraryRoot: string;
            pollIntervalSeconds: number;
            stabilitySeconds: number;
          };
          return jsonResponse({
            active: {
              libraryRoot: '/media/movies',
              pollIntervalSeconds: 5,
              stabilitySeconds: 15,
              tmdbTokenConfigured: true,
            },
            saved: {
              ...submitted,
              tmdbTokenConfigured: true,
            },
            restartRequired: true,
            restartAvailable: false,
            tokenChangePending: false,
            canChangeLibrary: false,
            dataDirectory: '/app/data',
            listenHost: '127.0.0.1',
            listenPort: 3000,
          });
        }
        const values = {
          libraryRoot: '/media/movies',
          pollIntervalSeconds: 5,
          stabilitySeconds: 15,
          tmdbTokenConfigured: true,
        };
        return jsonResponse({
          active: values,
          saved: values,
          restartRequired: false,
          restartAvailable: false,
          tokenChangePending: false,
          canChangeLibrary: false,
          dataDirectory: '/app/data',
          listenHost: '127.0.0.1',
          listenPort: 3000,
          ...settingsOverride,
        });
      }
      if (url === '/api/inbox') {
        return jsonResponse({ items: [initialItem] });
      }
      if (url === '/api/library') {
        return jsonResponse({
          folders: movieDeleted
            ? []
            : [{ ...libraryFolder, companions: companionPaths }],
          looseFiles: [],
          series,
          movieDeletionEnabled,
        });
      }
      if (url === '/api/library/companions/delete' && init?.method === 'POST') {
        const request = JSON.parse(String(init.body)) as {
          filePaths: string[];
        };
        companionPaths = companionPaths.filter(
          (path) => !request.filePaths.includes(path),
        );
        return jsonResponse({
          batchId: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
          deletedPaths: request.filePaths,
        });
      }
      if (url === '/api/library/movie/delete' && init?.method === 'POST') {
        movieDeleted = true;
        return jsonResponse({
          batchId: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
          deletedPaths: ['Amber Coast (2004)'],
        });
      }
      if (url === '/api/history') {
        return jsonResponse({ batches: historyBatches });
      }
      if (url.startsWith('/api/library/video-info?')) {
        const path = new URL(url, 'http://localhost').searchParams.get(
          'videoPath',
        );
        return jsonResponse(
          videoFileInfo(path ?? 'unknown.mkv', 5_000_000_000),
        );
      }
      if (url.startsWith(`/api/inbox/${itemId}/replacement?`)) {
        return jsonResponse(replacementPreview);
      }
      if (
        url === `/api/inbox/${itemId}/metadata` &&
        (!init?.method || init.method === 'GET')
      ) {
        return jsonResponse(movieMetadata);
      }
      if (url === `/api/inbox/${itemId}/metadata` && init?.method === 'PUT') {
        return jsonResponse({
          batchId: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
          current: {
            ...movieMetadata,
            lockedFields: ['title'],
            metadata: { ...movieMetadata.metadata, title: 'Manual title' },
          },
        });
      }
      if (url.endsWith('/undo') && init?.method === 'POST') {
        return jsonResponse({
          batchId: url.split('/')[3],
          status: 'undone',
        });
      }
      if (url.endsWith('/rematch') && init?.method === 'POST') {
        return jsonResponse(rematchResponse);
      }
      return jsonResponse({ error: 'Not found.' }, 404);
    },
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const jsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
};

describe('App', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage());
    mockDialog();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.pushState({}, '', '/');
  });

  it('moves appearance preferences to settings and keeps the selected theme across navigation', async () => {
    mockApi();
    render(<App />);
    await screen.findByText('Amber Coast');
    expect(
      screen.queryByRole('combobox', { name: 'Aspetto' }),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('banner')).queryByText('Aspetto'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Impostazioni' }));
    await screen.findByLabelText('Cartella della libreria');
    expect(window.location.pathname).toBe('/settings');
    expect(
      screen.getByRole('heading', { name: 'Impostazioni' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Impostazioni' }),
    ).toHaveAttribute('aria-current', 'page');
    fireEvent.change(screen.getByRole('combobox', { name: 'Aspetto' }), {
      target: { value: 'dark' },
    });
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('reelkeeper.theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: /Inbox/ }));
    expect(
      screen.queryByRole('combobox', { name: 'Aspetto' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Impostazioni' }));
    await screen.findByLabelText('Cartella della libreria');
    expect(screen.getByRole('combobox', { name: 'Aspetto' })).toHaveValue(
      'dark',
    );
  });

  it('requires explicit approval before reinitializing the database', async () => {
    const fetchMock = mockApi(inboxItem, [], [], inboxItem, {
      restartAvailable: true,
    });
    window.history.replaceState({}, '', '/settings');
    render(<App />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Re-inizializza database',
      }),
    );
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Inbox, abbinamenti, override, cache e cronologia saranno cancellati.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/server/database',
      expect.anything(),
    );
  });

  it('supports direct settings URLs and browser navigation back to settings', async () => {
    mockApi();
    window.history.replaceState({}, '', '/settings');
    localStorage.setItem('reelkeeper.theme', 'light');
    render(<App />);
    await screen.findByLabelText('Cartella della libreria');
    expect(
      screen.getByRole('heading', { name: 'Impostazioni' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Aspetto' })).toHaveValue(
      'light',
    );
    fireEvent.click(screen.getByRole('button', { name: /Inbox/ }));
    await screen.findByText('Amber Coast');
    act(() => {
      window.history.replaceState({}, '', '/settings');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByLabelText('Cartella della libreria');
    expect(
      screen.getByRole('heading', { name: 'Impostazioni' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Aspetto' })).toHaveValue(
      'light',
    );
  });

  it('shows save, restart and the restart warning at the top of settings only when needed', async () => {
    mockApi(inboxItem, [], [], inboxItem, {
      restartRequired: true,
      restartAvailable: true,
    });
    window.history.replaceState({}, '', '/library/film');
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Film' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Riavvia' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Impostazioni' }));
    await screen.findByLabelText('Cartella della libreria');
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Salva impostazioni' }),
      ).toBeEnabled(),
    );
    expect(screen.getByRole('button', { name: 'Riavvia' })).toBeInTheDocument();
    expect(screen.getByText(/Riavvio richiesto/)).toBeInTheDocument();
  });

  it('hides the restart action when there are no saved changes awaiting restart', async () => {
    mockApi();
    window.history.replaceState({}, '', '/settings');
    render(<App />);
    await screen.findByLabelText('Cartella della libreria');
    expect(
      screen.queryByRole('button', { name: 'Riavvia' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Salva impostazioni' }),
    ).toBeInTheDocument();
  });

  it('shows the saved-settings confirmation at the top and clears it when settings change', async () => {
    mockApi();
    window.history.replaceState({}, '', '/settings');
    render(<App />);
    const pollInterval = await screen.findByLabelText(
      'Intervallo scansioni (secondi)',
    );
    fireEvent.change(pollInterval, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salva impostazioni' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    const message = await screen.findByText(/Impostazioni salvate/);
    expect(message.closest('.settings-save-alert')).toBeInTheDocument();
    expect(
      screen.getByText(
        /Riavvio richiesto: i valori salvati non sono ancora attivi/,
      ),
    ).toBeInTheDocument();

    fireEvent.change(pollInterval, { target: { value: '9' } });
    expect(screen.queryByText(/Impostazioni salvate/)).not.toBeInTheDocument();
  });

  it('requires explicit approval before restarting the server', async () => {
    const fetchMock = mockApi(inboxItem, [], [], inboxItem, {
      restartRequired: true,
      restartAvailable: true,
    });
    window.history.replaceState({}, '', '/settings');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Riavvia' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Riavviare il server per applicare le impostazioni salvate?',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/server/restart',
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Riavvia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/server/restart',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ approved: true }),
        }),
      ),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Not found.');
  });

  it('shows live analysis, saving and organization in the header and clears disconnected activity', async () => {
    mockApi();
    class MockEventSource extends EventTarget {
      static instance: MockEventSource | null = null;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      close = vi.fn();

      constructor() {
        super();
        MockEventSource.instance = this;
      }
    }
    vi.stubGlobal('EventSource', MockEventSource);
    const { unmount } = render(<App />);
    const stream = MockEventSource.instance!;
    await screen.findByText('Amber Coast');
    const header = within(screen.getByRole('banner'));
    expect(header.getByText('Connessione in attesa')).toBeInTheDocument();
    act(() => stream.onopen?.());
    expect(header.getByText('In attesa di nuovi file')).toBeInTheDocument();
    for (const [phase, label] of [
      ['analyzing', 'Analisi del video'],
      ['saving', 'Salvataggio metadati e locandine'],
      ['organizing', 'Organizzazione di file e cartelle'],
    ]) {
      act(() => {
        stream.dispatchEvent(
          new MessageEvent('activity.updated', {
            data: JSON.stringify({
              operations: [{ id: itemId, phase, path: inboxItem.sourcePath }],
            }),
          }),
        );
      });
      expect(header.getByText(label!)).toBeInTheDocument();
      expect(header.getByText(inboxItem.sourcePath)).toHaveAttribute(
        'title',
        inboxItem.sourcePath,
      );
    }
    act(() =>
      stream.dispatchEvent(
        new MessageEvent('activity.updated', {
          data: JSON.stringify({ operations: [] }),
        }),
      ),
    );
    expect(header.getByText('In attesa di nuovi file')).toBeInTheDocument();
    expect(header.queryByText(inboxItem.sourcePath)).not.toBeInTheDocument();
    act(() => stream.onerror?.());
    expect(header.getByText('Connessione in attesa')).toBeInTheDocument();
    unmount();
    expect(stream.close).toHaveBeenCalledOnce();
  });

  it('renders the inbox and the recognition candidates', async () => {
    mockApi();
    render(<App />);

    expect(
      screen.getByRole('link', { name: /REELKEEPER/ }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Amber Coast')).toBeInTheDocument();
    expect(screen.getByText('Da verificare')).toBeInTheDocument();
  });

  it.each([
    ['ambiguous_year', "L'anno nel nome del file è ambiguo."],
    ['missing_year', "L'anno non è presente nel nome del file."],
    [
      'multiple_videos',
      'La cartella contiene più video e richiede una selezione.',
    ],
    ['no_candidates', 'TMDB non ha restituito risultati.'],
    ['unparseable_filename', 'Il nome del file non è stato riconosciuto.'],
    [
      'multiple_episodes',
      'Il file contiene più episodi: separalo in file singoli prima di organizzarlo.',
    ],
    [
      'ambiguous_series',
      'Più serie hanno lo stesso punteggio. Seleziona quella corretta.',
    ],
    [
      'invalid_episode',
      'Il numero di episodio non è valido: usa S01E01; per gli speciali usa S00E01.',
    ],
    ['unknown_reason', 'Questo elemento richiede una verifica manuale.'],
  ])(
    'preserves the review explanation for %s',
    async (reviewReason, message) => {
      const item: ApiInboxItem = {
        ...inboxItem,
        candidates: [],
        status: 'needs_review',
        reviewReason,
      };
      mockApi(item, [], [], item);
      window.history.pushState({}, '', `/inbox/${itemId}`);
      render(<App />);
      expect(await screen.findByText(message)).toBeInTheDocument();
    },
  );

  it('lets the user resolve a folder with two videos from the comparison dialog', async () => {
    const item: ApiInboxItem = {
      ...inboxItem,
      sourcePath: 'Amber Coast (2004)',
      videoPath: null,
      candidates: [],
      status: 'needs_review',
      reviewReason: 'multiple_videos',
    };
    const fetchMock = mockApi(item, [], [], item);
    const originalFetch = fetchMock.getMockImplementation();
    if (!originalFetch) throw new Error('Missing fetch mock.');
    const videoSide = (path: string, size: number) => ({
      videoPath: path,
      title: null,
      year: null,
      plot: null,
      posterUrl: null,
      linkedFiles: [path],
      file: videoFileInfo(path, size),
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === `/api/inbox/${itemId}/videos`) {
          return jsonResponse({
            folderPath: 'Amber Coast (2004)',
            left: videoSide('Amber Coast (2004)/A.mkv', 4_000_000_000),
            right: videoSide('Amber Coast (2004)/B.mkv', 6_000_000_000),
          });
        }
        if (String(input) === `/api/inbox/${itemId}/videos/resolve`) {
          return jsonResponse({
            batchId: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
            action: 'split',
            newFolderPath: 'B',
          });
        }
        return originalFetch(input, init);
      },
    );
    window.history.replaceState({}, '', `/inbox/${itemId}`);
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Seleziona video' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'La cartella contiene più video',
    });
    expect(dialog).toHaveTextContent('SINISTRA');
    expect(dialog).toHaveTextContent('DESTRA');
    expect(fetchMock).not.toHaveBeenCalledWith(
      `/api/inbox/${itemId}/videos/resolve`,
      expect.anything(),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Dividi in due cartelle' }),
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/inbox/${itemId}/videos/resolve`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ action: 'split', approved: true }),
        }),
      ),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/inbox'));
  });

  it.each(['movie', 'episode'] as const)(
    'offers to discard the new %s copy only after a destination conflict',
    async (mediaType) => {
      const item: ApiInboxItem = {
        ...inboxItem,
        mediaType,
        season: mediaType === 'episode' ? 1 : null,
        episode: mediaType === 'episode' ? 1 : null,
      };
      const fetchMock = mockApi(item, [], [], item);
      const originalFetch = fetchMock.getMockImplementation();
      if (!originalFetch) throw new Error('Missing fetch mock.');
      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input) === `/api/inbox/${itemId}/accept`) {
            return jsonResponse(
              { error: 'Destinazione occupata', code: 'destination_exists' },
              409,
            );
          }
          return originalFetch(input, init);
        },
      );
      window.history.replaceState({}, '', `/inbox/${itemId}`);
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: 'Accetta' }));
      fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
      const dialog = await screen.findByRole('dialog', {
        name: 'Destinazione già occupata',
      });
      expect(dialog).toHaveTextContent('ORIGINALE');
      expect(dialog).toHaveTextContent('NUOVO');
      expect(fetchMock).not.toHaveBeenCalledWith(
        '/api/library/companions/delete',
        expect.anything(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Accetta sinistra' }));
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/library/companions/delete',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({
              videoPath: item.videoPath,
              filePaths: [item.videoPath, ...libraryFolder.companions],
              approved: true,
            }),
          }),
        ),
      );
    },
  );

  it.each(['movie', 'episode'] as const)(
    'compares the %s copies and retries with explicit replacement on "Accetta destra"',
    async (mediaType) => {
      const item: ApiInboxItem = {
        ...inboxItem,
        mediaType,
        season: mediaType === 'episode' ? 1 : null,
        episode: mediaType === 'episode' ? 1 : null,
      };
      const fetchMock = mockApi(item, [], [], item, {}, true);
      const originalFetch = fetchMock.getMockImplementation();
      if (!originalFetch) throw new Error('Missing fetch mock.');
      const accepts: unknown[] = [];
      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input) === `/api/inbox/${itemId}/accept`) {
            const body = JSON.parse(String(init?.body)) as {
              replaceExisting?: boolean;
            };
            accepts.push(body);
            return body.replaceExisting
              ? jsonResponse(
                  {
                    batchId: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
                    current: movieMetadata,
                    moveBatchId: null,
                    moveStatus: 'moved',
                  },
                  200,
                )
              : jsonResponse(
                  {
                    error: 'Destinazione occupata',
                    code: 'destination_exists',
                  },
                  409,
                );
          }
          return originalFetch(input, init);
        },
      );
      window.history.replaceState({}, '', `/inbox/${itemId}`);
      render(<App />);
      await screen.findByRole('button', { name: 'Accetta' });
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(([url]) => String(url) === '/api/library'),
        ).toBe(true),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      fireEvent.click(screen.getByRole('button', { name: 'Accetta' }));
      fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
      const dialog = await screen.findByRole('dialog', {
        name: 'Destinazione già occupata',
      });
      expect(
        within(dialog).getByRole('region', { name: 'Originale (sinistra)' }),
      ).toHaveTextContent('Amber Coast (2004).mkv');
      expect(
        within(dialog).getByRole('region', { name: 'Nuovo (destra)' }),
      ).toHaveTextContent('12.0 Mb/s');
      fireEvent.click(screen.getByRole('button', { name: 'Accetta destra' }));
      await waitFor(() => expect(accepts).toHaveLength(2));
      expect(accepts[1]).toMatchObject({
        replaceExisting: true,
        approved: true,
      });
      expect(fetchMock).not.toHaveBeenCalledWith(
        '/api/library/companions/delete',
        expect.anything(),
      );
    },
  );

  it('shows the technical details of the video in the detail page', async () => {
    mockApi();
    window.history.replaceState({}, '', `/inbox/${itemId}`);
    render(<App />);
    expect(await screen.findByText('Dettagli tecnici')).toBeInTheDocument();
    expect(await screen.findByText('1920×1080')).toBeInTheDocument();
    expect(screen.getByText('8.4 Mb/s')).toBeInTheDocument();
    expect(screen.getByText('AAC 5.1 ita')).toBeInTheDocument();
  });

  it('allows organizing an already accepted loose video again', async () => {
    const item: ApiInboxItem = {
      ...inboxItem,
      sourcePath: 'Amber.Coast.2004.mkv',
      videoPath: 'Amber.Coast.2004.mkv',
      accepted: true,
      acceptedTmdbId: 33,
    };
    mockApi(item, [], [], item);
    window.history.replaceState({}, '', `/inbox/${itemId}`);
    render(<App />);
    expect(
      await screen.findByRole('button', { name: 'Organizza' }),
    ).toBeEnabled();
  });

  it.each([false, true])(
    'shows the review badge in detail only for unaccepted items (accepted: %s)',
    async (accepted) => {
      mockApi(inboxItem, [], [], {
        ...inboxItem,
        accepted,
        acceptedTmdbId: accepted ? 33 : null,
      });
      window.history.replaceState({}, '', `/inbox/${itemId}?from=library`);
      render(<App />);

      await screen.findByRole('heading', { name: 'Amber Coast' });
      if (accepted) {
        expect(screen.queryByText('Da verificare')).not.toBeInTheDocument();
      } else {
        expect(screen.getByText('Da verificare')).toBeInTheDocument();
      }
      expect(
        screen.getByRole('button', { name: 'Visualizza metadati' }),
      ).toBeEnabled();
    },
  );

  it('retains the saved TMDB identity in the editor even when search candidates no longer include it', async () => {
    const saved: ApiInboxItem = {
      ...inboxItem,
      accepted: true,
      acceptedTmdbId: 33,
      candidates: [
        {
          ...inboxItem.candidates[0]!,
          candidate: { id: 44, title: 'Different match', year: 2005 },
        },
      ],
    };
    mockApi(saved, [], [], saved);
    window.history.pushState({}, '', `/inbox/${itemId}`);
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Visualizza metadati' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Modifica' }));
    expect(
      await screen.findByRole('option', {
        name: 'Abbinamento salvato (TMDB 33)',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Abbinamento TMDB' }),
    ).toHaveValue('33');
  });

  it('browses series and seasons and opens the episode detail separately from movies', async () => {
    const episode: ApiInboxItem = {
      ...inboxItem,
      mediaType: 'episode',
      season: 1,
      episode: 2,
      parsedTitle: 'Quiet Signal',
      sourcePath:
        'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.mkv',
      videoPath:
        'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.mkv',
    };
    mockApi(
      episode,
      [],
      [
        {
          key: 'quiet-signal',
          title: 'Quiet Signal',
          year: 2020,
          posterUrl: null,
          seasons: [
            {
              season: 1,
              episodes: [
                {
                  episode: 2,
                  title: 'Second episode',
                  videoPath: episode.videoPath!,
                  companions: [
                    'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.nfo',
                  ],
                  inboxItemId: itemId,
                  accepted: true,
                },
              ],
            },
          ],
        },
      ],
      episode,
    );
    render(<App />);
    expect(
      await screen.findByText('Quiet Signal · S01E02'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Libreria' }));
    fireEvent.click(screen.getByRole('button', { name: 'Serie TV' }));
    expect(
      await screen.findByRole('heading', { name: 'Quiet Signal (2020)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Serie TV' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Stagione 1 · 1 episodio'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Apri episodio S01E02' }),
    );
    expect(await screen.findByText('DETTAGLIO EPISODIO')).toBeInTheDocument();
    expect(screen.getByText('Serie TV · S01E02')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.nfo',
      ),
    ).toBeInTheDocument();
  });

  it('opens a library detail and replaces candidates after rematch', async () => {
    const updatedItem: ApiInboxItem = {
      ...inboxItem,
      status: 'needs_review',
      candidates: [
        {
          candidate: { id: 44, title: 'Another Amber Coast', year: 2004 },
          titleScore: 90,
          score: 90,
          yearMatch: 'exact',
        },
      ],
      updatedAt: '2025-01-02T10:00:00.000Z',
    };
    const fetchMock = mockApi(updatedItem);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Libreria' }));
    expect(
      await screen.findByRole('heading', { name: 'Film' }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Apri Amber Coast (2004)' }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Amber Coast' }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Riesegui abbinamento/ }),
    );
    expect(await screen.findByText('Another Amber Coast')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/inbox/${itemId}/rematch`,
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(screen.getByText('Revisione')).toBeInTheDocument();
  });

  it('shows associated files and lets the user remove one with confirmation', async () => {
    const fetchMock = mockApi();
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Libreria' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Apri Amber Coast (2004)' }),
    );
    expect(
      await screen.findByText('Amber Coast (2004)/Amber.Coast.2004.nfo'),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Elimina file Amber Coast (2004)/Amber.Coast.2004.nfo',
        }),
      );
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Conferma' }));
    });
    expect(
      screen.getAllByText('Amber Coast (2004)/Amber.Coast.2004.mkv'),
    ).toHaveLength(3);
    await waitFor(() =>
      expect(
        screen.queryByText('Amber Coast (2004)/Amber.Coast.2004.nfo'),
      ).not.toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/library/companions/delete',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('hides whole-movie deletion when disabled', async () => {
    mockApi();
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Libreria' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Apri Amber Coast (2004)' }),
    );
    expect(
      screen.queryByRole('button', { name: 'Elimina' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Elimina file Amber Coast (2004)/Amber.Coast.2004.nfo',
      }),
    ).toBeInTheDocument();
  });

  it('removes the movie folder from the detail header when enabled', async () => {
    const fetchMock = mockApi(inboxItem, [], [], inboxItem, {}, true);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Libreria' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Apri Amber Coast (2004)' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Elimina' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Conferma' }));

    expect(
      await screen.findByText('Nessun film in libreria'),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/library/movie/delete',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('edits metadata with explicit approval and locks changed fields', async () => {
    const fetchMock = mockApi();
    render(<App />);

    fireEvent.click(await screen.findByText('Amber Coast'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Visualizza metadati' }),
    );
    expect(
      await screen.findByText('Amber Coast (2004)/Amber.Coast.2004.nfo'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Modifica' }));
    const titleInput = await screen.findByRole('textbox', { name: 'Titolo' });
    fireEvent.change(titleInput, { target: { value: 'Manual title' } });
    expect(titleInput).toHaveValue('Manual title');

    fireEvent.click(screen.getByRole('button', { name: 'Salva modifiche' }));
    expect(fetchMock).not.toHaveBeenCalledWith(
      `/api/inbox/${itemId}/metadata`,
      expect.objectContaining({ method: 'PUT' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    expect(
      await screen.findByText(
        'Metadati salvati e registrati nella cronologia.',
      ),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/inbox/${itemId}/metadata`,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          tmdbId: 33,
          metadata: { title: 'Manual title' },
          lockedFields: ['title'],
          approved: true,
        }),
      }),
    );
  });

  it('keeps unsaved metadata when either editor-close confirmation is cancelled', async () => {
    mockApi();
    window.history.replaceState({}, '', `/inbox/${itemId}`);
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Visualizza metadati' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Modifica' }));
    const title = await screen.findByRole('textbox', { name: 'Titolo' });
    fireEvent.change(title, { target: { value: 'Manual title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    const confirmation = screen.getAllByRole('dialog').at(-1);
    expect(confirmation).toHaveTextContent(
      'Annullare le modifiche ai metadati non salvate?',
    );
    fireEvent.click(
      within(confirmation!).getByRole('button', { name: 'Annulla' }),
    );
    expect(title).toHaveValue('Manual title');

    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    expect(
      await screen.findByRole('button', { name: 'Modifica' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chiudi' }));
    await waitFor(() => expect(title).not.toBeInTheDocument());
  });

  it.each([
    ['movie', 'Accetto questo abbinamento'],
    ['episode', 'Accetto questa serie'],
  ] as const)(
    'does not accept a %s candidate without explicit approval',
    async (mediaType, message) => {
      const item: ApiInboxItem = {
        ...inboxItem,
        mediaType,
        season: mediaType === 'episode' ? 1 : null,
        episode: mediaType === 'episode' ? 2 : null,
      };
      const fetchMock = mockApi(item, [], [], item);
      window.history.replaceState({}, '', `/inbox/${itemId}`);
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: 'Accetta' }));
      expect(screen.getByRole('dialog')).toHaveTextContent(message);
      expect(fetchMock).not.toHaveBeenCalledWith(
        `/api/inbox/${itemId}/accept`,
        expect.anything(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
      expect(fetchMock).not.toHaveBeenCalledWith(
        `/api/inbox/${itemId}/accept`,
        expect.anything(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Accetta' }));
      fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          `/api/inbox/${itemId}/accept`,
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({
              tmdbId: 33,
              organize: true,
              approved: true,
            }),
          }),
        ),
      );
    },
  );

  it('displays operation history and asks before undoing a batch', async () => {
    const batch: ApiHistoryBatch = {
      id: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
      status: 'completed',
      createdAt: '2025-01-01T10:00:00.000Z',
      completedAt: '2025-01-01T10:00:01.000Z',
      undoneAt: null,
      errorMessage: null,
      operations: [
        {
          type: 'write_nfo',
          sourcePath: null,
          destinationPath: 'Amber Coast (2004)/Amber Coast.nfo',
          status: 'completed',
        },
      ],
    };
    const fetchMock = mockApi(inboxItem, [batch]);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Cronologia' }));
    expect(await screen.findByText('Scrittura NFO')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));

    expect(screen.getByRole('dialog')).toHaveTextContent(
      "I file modificati dopo l'operazione non verranno sovrascritti.",
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      `/api/history/${batch.id}/undo`,
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/history/${batch.id}/undo`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ approved: true }),
        }),
      );
    });
  });
});
