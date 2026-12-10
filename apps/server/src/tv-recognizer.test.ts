import { recognizeMovieFilename } from './recognizer.js';

describe('TV recognition', () => {
  const show = { id: 33, title: 'Quiet Signal', year: 2020 };
  it('uses TV search and scores an exact series title without requiring a year', async () => {
    const provider = {
      searchMovies: vi.fn(),
      searchTvShows: vi.fn(async () => [show]),
    };
    const result = await recognizeMovieFilename(
      'Quiet.Signal.S01E01.1080p.mkv',
      provider,
    );
    expect(result).toMatchObject({
      status: 'candidates_found',
      candidates: [{ score: 100 }],
    });
    expect(provider.searchTvShows).toHaveBeenCalledWith(
      'Quiet Signal',
      undefined,
    );
    expect(provider.searchMovies).not.toHaveBeenCalled();
  });
  it('leaves remakes with equal scores and multi-episode files for review', async () => {
    const provider = {
      searchMovies: vi.fn(),
      searchTvShows: vi.fn(async () => [show, { ...show, id: 34, year: 2024 }]),
    };
    expect(
      await recognizeMovieFilename('Quiet.Signal.S01E01.mkv', provider),
    ).toMatchObject({
      status: 'needs_review',
      reviewReason: 'ambiguous_series',
    });
    expect(
      await recognizeMovieFilename('Quiet.Signal.S01E01E02.mkv', provider),
    ).toMatchObject({
      status: 'needs_review',
      reviewReason: 'multiple_episodes',
      candidates: [],
    });
    expect(provider.searchTvShows).toHaveBeenCalledTimes(1);
  });
  it('uses series premiere year to disambiguate remakes', async () => {
    const provider = {
      searchMovies: vi.fn(),
      searchTvShows: vi.fn(async () => [{ ...show, id: 34, year: 2024 }, show]),
    };
    const result = await recognizeMovieFilename(
      'Quiet.Signal.2020.S01E01.mkv',
      provider,
    );
    expect(result.candidates.map((candidate) => candidate.score)).toEqual([
      100, 60,
    ]);
  });
});
