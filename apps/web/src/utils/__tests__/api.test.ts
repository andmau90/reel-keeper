import type { ApiInboxItem } from '@reelkeeper/shared';
import { requestInboxItems } from '../api';

const item = (index: number): ApiInboxItem => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  sourcePath: `Movie ${index}/Movie ${index}.mkv`,
  videoPath: `Movie ${index}/Movie ${index}.mkv`,
  status: 'organized',
  accepted: false,
  acceptedTmdbId: null,
  mediaType: 'movie',
  season: null,
  episode: null,
  parsedTitle: null,
  parsedYear: null,
  candidates: [],
  reviewReason: null,
  errorMessage: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-01T00:00:00.000Z',
});

const page = (from: number, count: number) =>
  new Response(
    JSON.stringify({
      items: Array.from({ length: count }, (_, i) => item(from + i)),
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );

describe('requestInboxItems', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads every page until a short page arrives', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(page(0, 100))
      .mockResolvedValueOnce(page(100, 100))
      .mockResolvedValueOnce(page(200, 7));
    vi.stubGlobal('fetch', fetch);

    const result = await requestInboxItems();

    expect(result.items).toHaveLength(207);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/inbox',
      '/api/inbox?limit=100&offset=100',
      '/api/inbox?limit=100&offset=200',
    ]);
  });

  it('makes a single request for a short first page', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(page(0, 3));
    vi.stubGlobal('fetch', fetch);

    expect((await requestInboxItems()).items).toHaveLength(3);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
