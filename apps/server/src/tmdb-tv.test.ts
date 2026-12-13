import { TmdbClient } from './tmdb-client.js';

describe('TMDB TV API', () => {
  it('keeps movie and TV caches separate, uses Italian with English fallback, and preserves episode identity', async () => {
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const english = url.searchParams.get('language') === 'en-US';
      if (url.pathname === '/3/search/tv')
        return Response.json({
          results: [
            {
              id: 33,
              name: english ? 'Quiet Signal' : 'Segnale quieto',
              original_name: 'Quiet Signal',
              first_air_date: '2020-01-01',
              overview: english ? 'English plot' : '',
            },
          ],
        });
      if (url.pathname === '/3/search/movie')
        return Response.json({
          results: [
            {
              id: 33,
              title: 'Different movie',
              original_title: 'Different movie',
              release_date: '2020-01-01',
              overview: 'Movie plot',
            },
          ],
        });
      if (url.pathname.endsWith('/alternative_titles'))
        return Response.json({ id: 33, titles: [], results: [] });
      return Response.json({
        id: 1101,
        name: english ? 'Pilot' : 'Pilota',
        overview: english ? 'Episode plot' : '',
        season_number: 1,
        episode_number: 1,
        air_date: '2020-01-02',
        runtime: 0,
        still_path: '/still.jpg',
      });
    });
    const client = new TmdbClient({ accessToken: 'test-token', fetcher });
    const tv = await client.searchTvShows('Quiet Signal', 2020);
    expect(tv[0]).toMatchObject({
      title: 'Segnale quieto',
      overview: 'English plot',
      year: 2020,
    });
    expect(
      fetcher.mock.calls
        .map(([url]) => String(url))
        .some((url) => url.includes('first_air_date_year=2020')),
    ).toBe(true);
    expect((await client.searchMovies('Quiet Signal', 2020))[0]?.title).toBe(
      'Different movie',
    );
    const episode = await client.getTvEpisodeDetails(33, 1, 1);
    expect(episode).toMatchObject({
      id: 1101,
      title: 'Pilota',
      overview: 'Episode plot',
      backdropPath: '/still.jpg',
      runtime: null,
    });
    const calls = fetcher.mock.calls.length;
    await client.searchTvShows('Quiet Signal', 2020);
    await client.getTvEpisodeDetails(33, 1, 1);
    expect(fetcher).toHaveBeenCalledTimes(calls);
  });

  it('rejects mismatched episodes and HTTP errors without applying fallbacks as successes', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({
        id: 1102,
        name: 'Wrong episode',
        overview: 'Plot',
        season_number: 1,
        episode_number: 2,
      }),
    );
    const client = new TmdbClient({ accessToken: 'test-token', fetcher });
    await expect(client.getTvEpisodeDetails(33, 1, 1)).rejects.toThrow(
      'different episode',
    );
    fetcher.mockImplementationOnce(
      async () => new Response(null, { status: 429 }),
    );
    await expect(client.searchTvShows('Quiet Signal')).rejects.toThrow(
      'rate limit',
    );
    await expect(client.getTvEpisodeDetails(33, 1, 0)).rejects.toThrow(
      'Invalid TV episode',
    );
  });
});
