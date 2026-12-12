import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MovieSearchProvider } from '../recognizer.js';
import { openDatabase, type SqliteDatabase } from '../db/connection.js';
import {
  listInboxItems,
  LibraryWatcher,
  type InboxItem,
} from './library-watcher.js';

async function createFixture(
  provider?: MovieSearchProvider,
  acceptCandidate?: (item: InboxItem, tmdbId: number) => Promise<void>,
) {
  const temporaryDirectory = await mkdtemp(
    join(tmpdir(), 'reelkeeper-watcher-'),
  );
  const libraryRoot = join(temporaryDirectory, 'movies');
  const dataDirectory = join(temporaryDirectory, 'data');
  await mkdir(libraryRoot);
  const database = openDatabase(dataDirectory);
  const errors: Error[] = [];
  const requests: Array<{ query: string; year?: number }> = [];
  let now = Date.now();
  let activeRequests = 0;
  let maxActiveRequests = 0;
  const searchProvider: MovieSearchProvider = provider ?? {
    async searchMovies(query, year) {
      requests.push({ query, year });
      activeRequests += 1;
      maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
      await new Promise((resolve) => setTimeout(resolve, 5));
      activeRequests -= 1;
      return [{ id: 1, title: query, year }];
    },
  };
  const watcher = new LibraryWatcher({
    database,
    libraryRoot,
    provider: searchProvider,
    pollIntervalMs: 5000,
    stablePolls: 3,
    onError: (error) => errors.push(error),
    acceptCandidate,
    now: () => now,
  });

  return {
    temporaryDirectory,
    libraryRoot,
    dataDirectory,
    database,
    errors,
    requests,
    watcher,
    advanceClock: (milliseconds = 5000) => {
      now += milliseconds;
    },
    getNow: () => now,
    getMaxActiveRequests: () => maxActiveRequests,
  };
}

describe('LibraryWatcher', () => {
  it('keeps items when scans are empty until repeatedly confirmed', async () => {
    const fixture = await createFixture();
    const video = join(fixture.libraryRoot, 'Amber.Coast.2004.mkv');
    try {
      await writeFile(video, 'video bytes');
      await fixture.watcher.pollOnce();
      await rm(video);

      for (let scan = 0; scan < 2; scan += 1) {
        fixture.advanceClock();
        await fixture.watcher.pollOnce();
        expect(listInboxItems(fixture.database)[0]?.status).not.toBe('missing');
      }
      expect(fixture.errors).toHaveLength(2);

      fixture.advanceClock();
      await fixture.watcher.pollOnce();
      expect(listInboxItems(fixture.database)[0]?.status).toBe('missing');
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('does not automatically accept tied top candidates', async () => {
    const accept = vi.fn(async () => undefined);
    const fixture = await createFixture(undefined, accept);
    try {
      await writeFile(
        join(fixture.libraryRoot, 'Amber.Coast.2004.mkv'),
        'video bytes',
      );
      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();
      const item = listInboxItems(fixture.database)[0]!;
      const candidate = (id: number) => ({
        candidate: { id, title: 'Amber Coast', year: 2004 },
        titleScore: 100,
        score: 100,
        yearMatch: 'exact',
      });
      fixture.database
        .prepare(
          "UPDATE inbox_items SET status = 'candidates_found', candidates = ? WHERE id = ?",
        )
        .run(JSON.stringify([candidate(1), candidate(2)]), item.id);

      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();

      expect(accept).not.toHaveBeenCalled();
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('records nested TV and movie paths without a three-segment limit', async () => {
    const fixture = await createFixture();
    const nestedDirectory = join(
      fixture.libraryRoot,
      'ZZQXQ Deep Echoes (2091)',
      'Extra',
      'Nidificata',
      'Stagione 03',
    );
    try {
      await mkdir(nestedDirectory, { recursive: true });
      await writeFile(
        join(nestedDirectory, 'ZZQXQ Deep Echoes S03E01.webm'),
        'nested episode',
      );
      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();

      expect(listInboxItems(fixture.database)[0]).toMatchObject({
        sourcePath:
          'ZZQXQ Deep Echoes (2091)/Extra/Nidificata/Stagione 03/ZZQXQ Deep Echoes S03E01.webm',
        videoPath:
          'ZZQXQ Deep Echoes (2091)/Extra/Nidificata/Stagione 03/ZZQXQ Deep Echoes S03E01.webm',
        mediaType: 'episode',
      });
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it.each([89, 90, 91, 100])(
    'automatically accepts score %i only when strictly above 90',
    async (score) => {
      const accept = vi.fn(async () => undefined);
      const fixture = await createFixture(undefined, accept);
      try {
        await writeFile(
          join(fixture.libraryRoot, 'Amber.Coast.2004.mkv'),
          'video bytes',
        );
        await fixture.watcher.pollOnce();
        await fixture.watcher.waitForIdle();
        const item = listInboxItems(fixture.database)[0]!;
        fixture.database
          .prepare(
            "UPDATE inbox_items SET status = 'candidates_found', candidates = ? WHERE id = ?",
          )
          .run(
            JSON.stringify([
              {
                candidate: { id: 2, title: 'Weaker candidate', year: 2004 },
                titleScore: 80,
                score: 80,
                yearMatch: 'exact',
              },
              {
                candidate: { id: 1, title: 'Amber Coast', year: 2004 },
                titleScore: score,
                score,
                yearMatch: 'exact',
              },
            ]),
            item.id,
          );
        fixture.advanceClock();
        await fixture.watcher.pollOnce();
        await fixture.watcher.waitForIdle();
        expect(accept).toHaveBeenCalledTimes(score > 90 ? 1 : 0);
        if (score > 90) {
          expect(accept).toHaveBeenCalledWith(
            expect.objectContaining({ id: item.id }),
            1,
          );
        }
      } finally {
        await fixture.watcher.stop();
        fixture.database.close();
        await rm(fixture.temporaryDirectory, { recursive: true, force: true });
      }
    },
  );

  it('surfaces automatic acceptance failures without retrying every poll', async () => {
    const accept = vi.fn(async () => {
      throw new Error('Destination conflict');
    });
    const fixture = await createFixture(undefined, accept);
    try {
      await writeFile(
        join(fixture.libraryRoot, 'Amber.Coast.2004.mkv'),
        'video',
      );
      for (let poll = 0; poll < 5; poll += 1) {
        await fixture.watcher.pollOnce();
        await fixture.watcher.waitForIdle();
        fixture.advanceClock();
      }
      expect(accept).toHaveBeenCalledTimes(1);
      expect(listInboxItems(fixture.database)[0]).toMatchObject({
        status: 'error',
        errorMessage: 'Automatic acceptance failed: Destination conflict',
      });
      expect(fixture.errors).toHaveLength(1);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('waits for three unchanged intervals before recognizing a file', async () => {
    const fixture = await createFixture();
    const videoPath = join(fixture.libraryRoot, 'Amber.Coast.2004.mkv');
    try {
      await writeFile(videoPath, 'video bytes');

      await fixture.watcher.pollOnce();
      fixture.advanceClock();
      await fixture.watcher.pollOnce();
      fixture.advanceClock();
      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();
      expect(listInboxItems(fixture.database)[0]).toMatchObject({
        sourcePath: 'Amber.Coast.2004.mkv',
        status: 'observing',
        stableIntervals: 2,
      });
      expect(fixture.requests).toEqual([]);

      fixture.advanceClock();
      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();

      expect(listInboxItems(fixture.database)[0]).toMatchObject({
        status: 'candidates_found',
        parsedTitle: 'Amber Coast',
        parsedYear: 2004,
        stableIntervals: 3,
        candidates: [{ candidate: { id: 1 }, score: 100 }],
      });
      expect(fixture.requests).toEqual([{ query: 'Amber Coast', year: 2004 }]);
      expect(await readFile(videoPath, 'utf8')).toBe('video bytes');
      expect(fixture.errors).toEqual([]);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('keeps a single-video movie folder organized and out of recognition', async () => {
    const fixture = await createFixture();
    const folder = join(fixture.libraryRoot, 'Amber Coast (2004)');
    try {
      await mkdir(folder);
      await writeFile(join(folder, 'Amber Coast (2004).mkv'), 'video bytes');
      await writeFile(join(folder, 'Amber Coast (2004).nfo'), '<movie />');

      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();

      expect(listInboxItems(fixture.database)).toMatchObject([
        {
          sourcePath: 'Amber Coast (2004)/Amber Coast (2004).mkv',
          status: 'organized',
          accepted: false,
          candidates: [],
        },
      ]);
      expect(fixture.requests).toEqual([]);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('observes a single-video folder with release-style names for recognition', async () => {
    const fixture = await createFixture();
    const folder = join(fixture.libraryRoot, 'Amber.Coast.2004.1080p-GRP');
    try {
      await mkdir(folder);
      await writeFile(join(folder, 'Amber.Coast.2004.mkv'), 'video bytes');

      await fixture.watcher.pollOnce();

      expect(listInboxItems(fixture.database)).toMatchObject([
        { status: 'observing' },
      ]);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('does not count repeated scans faster than the configured poll interval', async () => {
    const fixture = await createFixture();
    try {
      await writeFile(
        join(fixture.libraryRoot, 'Amber.Coast.2004.mkv'),
        'video bytes',
      );
      await fixture.watcher.pollOnce();
      await fixture.watcher.pollOnce();
      await fixture.watcher.pollOnce();
      expect(listInboxItems(fixture.database)[0]?.stableIntervals).toBe(0);

      fixture.advanceClock(4999);
      await fixture.watcher.pollOnce();
      expect(listInboxItems(fixture.database)[0]?.stableIntervals).toBe(0);

      fixture.advanceClock(1);
      await fixture.watcher.pollOnce();
      expect(listInboxItems(fixture.database)[0]?.stableIntervals).toBe(1);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('recognizes multiple stable files with concurrency fixed at one', async () => {
    const fixture = await createFixture();
    try {
      await writeFile(
        join(fixture.libraryRoot, 'Amber.Coast.2004.mkv'),
        'amber',
      );
      await writeFile(
        join(fixture.libraryRoot, 'Quiet.Planet.1998.mkv'),
        'quiet',
      );

      for (let poll = 0; poll < 4; poll += 1) {
        await fixture.watcher.pollOnce();
        fixture.advanceClock();
      }
      await fixture.watcher.waitForIdle();

      expect(fixture.getMaxActiveRequests()).toBe(1);
      expect(fixture.requests).toHaveLength(2);
      expect(
        listInboxItems(fixture.database).map((item) => item.status),
      ).toEqual(['candidates_found', 'candidates_found']);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('marks stable multi-video folders for review without choosing a video', async () => {
    const fixture = await createFixture();
    const folder = join(fixture.libraryRoot, 'Collection');
    try {
      await mkdir(folder);
      await writeFile(join(folder, 'Part.One.2001.mkv'), 'one');
      await writeFile(join(folder, 'Part.Two.2001.mkv'), 'two');

      for (let poll = 0; poll < 4; poll += 1) {
        await fixture.watcher.pollOnce();
        fixture.advanceClock();
      }
      await fixture.watcher.waitForIdle();

      expect(listInboxItems(fixture.database)).toMatchObject([
        {
          sourcePath: 'Collection',
          videoPath: null,
          status: 'needs_review',
          reviewReason: 'multiple_videos',
        },
      ]);
      expect(fixture.requests).toEqual([]);
    } finally {
      await fixture.watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('recovers interrupted queue work from SQLite after reopening the database', async () => {
    const fixture = await createFixture();
    const videoName = 'Amber.Coast.2004.mkv';
    try {
      await writeFile(join(fixture.libraryRoot, videoName), 'video bytes');
      await fixture.watcher.pollOnce();
      await fixture.watcher.waitForIdle();
      const item = listInboxItems(fixture.database)[0];
      expect(item).toBeDefined();
      fixture.database
        .prepare(`UPDATE inbox_items SET status = 'processing' WHERE id = ?`)
        .run(item?.id);
      fixture.database.close();

      const database: SqliteDatabase = openDatabase(fixture.dataDirectory);
      const watcher = new LibraryWatcher({
        database,
        libraryRoot: fixture.libraryRoot,
        provider: {
          async searchMovies(query, year) {
            return [{ id: 1, title: query, year }];
          },
        },
        pollIntervalMs: 5000,
        stablePolls: 3,
        onError: (error) => fixture.errors.push(error),
        now: fixture.getNow,
      });

      try {
        await watcher.start();
        await watcher.waitForIdle();
        expect(listInboxItems(database)[0]).toMatchObject({
          status: 'candidates_found',
          parsedTitle: 'Amber Coast',
        });
      } finally {
        await watcher.stop();
        database.close();
      }
    } finally {
      await fixture.watcher.stop();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });
});
