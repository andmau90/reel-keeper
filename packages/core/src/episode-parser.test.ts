import { parseEpisodeFilename } from './episode-parser.js';
import { planEpisodeMove } from './episode-planner.js';

describe('episode parsing', () => {
  it.each([
    ['Quiet.Signal.S01E02.1080p.WEB-DL.mkv', 'Quiet Signal', null, 1, 2],
    ['Quiet Signal (2020) - 2x03.mp4', 'Quiet Signal', 2020, 2, 3],
    ['Quiet.Signal.S00E01.720p.mkv', 'Quiet Signal', null, 0, 1],
    ['Quiet Signal (2020)/Season 01/S01E02.mkv', 'Quiet Signal', 2020, 1, 2],
    ['Quiet Signal\\Stagione 02\\2x03.mkv', 'Quiet Signal', null, 2, 3],
    [
      'Quiet Signal/Quiet Signal.S01.E11 - Pilot.mp4',
      'Quiet Signal',
      null,
      1,
      11,
    ],
    ['Quiet Signal S02 E05.mkv', 'Quiet Signal', null, 2, 5],
  ])('parses %s', (path, title, year, season, episode) => {
    expect(parseEpisodeFilename(String(path))).toMatchObject({
      title,
      year,
      season,
      episode,
      multipleEpisodes: false,
    });
  });

  it.each([
    'Quiet.Signal.S01E01E02.mkv',
    'Quiet.Signal.S01E01-E03.mkv',
    'Quiet.Signal.S01E01-02.mkv',
    'Quiet.Signal.1x01-1x02.mkv',
  ])('flags multi-episode file %s', (path) => {
    expect(parseEpisodeFilename(path)?.multipleEpisodes).toBe(true);
  });

  it('does not classify a movie as an episode and retains titleless episodes for review', () => {
    expect(parseEpisodeFilename('Quiet.Signal.2020.mkv')).toBeNull();
    expect(parseEpisodeFilename('S01E01.mkv')).toMatchObject({
      title: '',
      season: 1,
      episode: 1,
    });
  });

  it('does not read a lone E1 token in a movie name as an absolute episode', () => {
    expect(parseEpisodeFilename('Quiet Signal E1.mkv')).toBeNull();
    expect(parseEpisodeFilename('Quiet Signal E012.mkv')).toMatchObject({
      numbering: 'absolute',
      absoluteEpisode: 12,
    });
  });
});

describe('episode placement', () => {
  const input = {
    sourcePath: 'Quiet.Signal.S01E02.mkv',
    companions: ['Quiet.Signal.S01E02.it.srt'],
    existingPaths: ['Quiet.Signal.S01E02.mkv', 'Quiet.Signal.S01E02.it.srt'],
    title: 'Quiet Signal',
    year: 2020,
    season: 1,
    episode: 2,
  };
  it('plans show and season folders, moving only this episode and its sidecars', () => {
    expect(planEpisodeMove(input)).toMatchObject({
      status: 'ready',
      videoPath:
        'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.mkv',
      operations: [
        { type: 'mkdir', to: 'Quiet Signal (2020)' },
        { type: 'mkdir', to: 'Quiet Signal (2020)/Season 01' },
        {
          type: 'move',
          from: input.sourcePath,
          to: 'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.mkv',
        },
        {
          type: 'move',
          from: input.companions[0],
          to: 'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.it.srt',
        },
      ],
    });
  });
  it('merges into existing series/season directories but refuses duplicate episodes', () => {
    const existingPaths = [
      ...input.existingPaths,
      'Quiet Signal (2020)',
      'Quiet Signal (2020)/Season 01',
    ];
    expect(
      planEpisodeMove({ ...input, existingPaths }).operations,
    ).toHaveLength(2);
    existingPaths.push(
      'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.mkv',
    );
    expect(planEpisodeMove({ ...input, existingPaths })).toMatchObject({
      status: 'review',
      reviewReason: 'destination_exists',
      operations: [],
    });
  });
  it('refuses traversal paths, missing year and unmatched companions', () => {
    expect(
      planEpisodeMove({ ...input, sourcePath: '../Outside.mkv' }).status,
    ).toBe('review');
    expect(planEpisodeMove({ ...input, year: null }).reviewReason).toBe(
      'missing_year',
    );
    expect(
      planEpisodeMove({ ...input, companions: ['Other.srt'] }).reviewReason,
    ).toBe('unmatched_companion');
  });
});
