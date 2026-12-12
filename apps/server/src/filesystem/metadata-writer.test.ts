import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/connection.js';
import { TmdbClient } from '../tmdb-client.js';
import { OperationExecutor } from './operation-executor.js';
import { MovieMetadataWriter } from './metadata-writer.js';
import { acceptInboxCandidate } from '../index.js';
import { LibraryWatcher, listInboxItems } from './library-watcher.js';
import { InboxEventBus } from '../inbox-events.js';

const folderName = 'Amber Coast (2004)';
const videoName = `${folderName}.mkv`;

const details = {
  id: 33,
  title: 'Amber Coast',
  original_title: 'Amber Coast',
  release_date: '2004-04-03',
  overview: 'A story.',
  tagline: 'A phrase.',
  runtime: 108,
  genres: [{ id: 18, name: 'Drama' }],
  production_companies: [{ id: 1, name: 'Studio' }],
  vote_average: 7.4,
  vote_count: 900,
  poster_path: '/poster.jpg',
  backdrop_path: '/backdrop.jpg',
  credits: {
    crew: [{ name: 'Ada Director', job: 'Director' }],
    cast: [{ name: 'Actor One', character: 'Lead', order: 0 }],
  },
};

async function createFixture() {
  const temporaryDirectory = await mkdtemp(
    join(tmpdir(), 'reelkeeper-metadata-'),
  );
  const libraryRoot = join(temporaryDirectory, 'movies');
  const dataDirectory = join(temporaryDirectory, 'data');
  const folder = join(libraryRoot, folderName);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, videoName), 'video');
  const database = openDatabase(dataDirectory);
  const requests: string[] = [];
  const tmdb = new TmdbClient({
    accessToken: 'test-access-token',
    fetcher: async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.startsWith('https://image.tmdb.org/')) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response(JSON.stringify(details));
    },
  });
  const executor = new OperationExecutor(database, libraryRoot, dataDirectory);

  return {
    temporaryDirectory,
    libraryRoot,
    folder,
    database,
    requests,
    writer: new MovieMetadataWriter(database, libraryRoot, tmdb, executor),
    executor,
  };
}

describe('MovieMetadataWriter', () => {
  it('does not write metadata when the destination movie folder already exists', async () => {
    const fixture = await createFixture();
    const looseName = 'Amber.Coast.2004.mkv';
    let now = Date.now();
    const watcher = new LibraryWatcher({
      database: fixture.database,
      libraryRoot: fixture.libraryRoot,
      provider: {
        searchMovies: async () => [
          { id: 33, title: 'Amber Coast', year: 2004 },
        ],
      },
      pollIntervalMs: 1000,
      stablePolls: 1,
      now: () => now,
      onError: (error) => {
        throw error;
      },
    });
    try {
      await writeFile(join(fixture.libraryRoot, looseName), 'new video');
      await writeFile(
        join(fixture.libraryRoot, 'Amber.Coast.2004.it.srt'),
        'subtitle',
      );
      await watcher.pollOnce();
      await watcher.waitForIdle();
      now += 1000;
      await watcher.pollOnce();
      await watcher.waitForIdle();
      const item = listInboxItems(fixture.database).find(
        (entry) => entry.videoPath === looseName,
      );
      expect(item).toBeDefined();
      if (!item) throw new Error('Loose movie was not scanned.');
      await expect(
        acceptInboxCandidate(
          {
            database: fixture.database,
            libraryRoot: fixture.libraryRoot,
            metadataWriter: fixture.writer,
            operationExecutor: fixture.executor,
          },
          item,
          { tmdbId: 33, approved: true, organize: true },
        ),
      ).rejects.toThrow('destination_exists');
      expect(await readFile(join(fixture.libraryRoot, looseName), 'utf8')).toBe(
        'new video',
      );
      expect(await readFile(join(fixture.folder, videoName), 'utf8')).toBe(
        'video',
      );
      await expect(
        readFile(join(fixture.libraryRoot, 'Amber.Coast.2004.nfo')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
      expect(fixture.requests).toEqual([]);
      expect(fixture.executor.listHistory()).toEqual([]);
    } finally {
      await watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('automatically accepts a high-confidence movie and keeps its organized paths stable', async () => {
    const fixture = await createFixture();
    const looseName = 'Amber.Coast.2004.1080p.AC3.mkv';
    const organizedName = `${folderName} 1080p AC3.mkv`;
    const errors: Error[] = [];
    const inboxEvents = new InboxEventBus();
    const activityListener = vi.fn();
    inboxEvents.subscribeActivity(activityListener);
    let now = Date.now();
    const watcher = new LibraryWatcher({
      database: fixture.database,
      inboxEvents,
      libraryRoot: fixture.libraryRoot,
      provider: {
        searchMovies: async () => [
          { id: 33, title: 'Amber Coast', year: 2004 },
        ],
      },
      pollIntervalMs: 1000,
      stablePolls: 1,
      now: () => now,
      onError: (error) => errors.push(error),
      acceptCandidate: async (item, tmdbId) => {
        await acceptInboxCandidate(
          {
            database: fixture.database,
            libraryRoot: fixture.libraryRoot,
            metadataWriter: fixture.writer,
            operationExecutor: fixture.executor,
            inboxEvents,
          },
          item,
          { tmdbId, approved: true, organize: true },
        );
      },
    });
    try {
      // The fixture's original folder would conflict with the intended destination.
      await rm(fixture.folder, { recursive: true });
      await writeFile(join(fixture.libraryRoot, looseName), 'video bytes');
      await writeFile(
        join(fixture.libraryRoot, 'Amber.Coast.2004.1080p.AC3-clearlogo.png'),
        'logo',
      );
      await watcher.pollOnce();
      await watcher.waitForIdle();
      now += 1000;
      await watcher.pollOnce();
      await watcher.waitForIdle();
      const target = `${folderName}/${organizedName}`;
      const item = listInboxItems(fixture.database)[0]!;
      expect(item).toMatchObject({
        sourcePath: target,
        videoPath: target,
        accepted: true,
        acceptedTmdbId: 33,
        status: 'candidates_found',
      });
      expect(await readFile(join(fixture.folder, organizedName), 'utf8')).toBe(
        'video bytes',
      );
      expect(
        await readFile(
          join(fixture.folder, `${folderName} 1080p AC3-poster.jpg`),
        ),
      ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(
        await readFile(
          join(fixture.folder, `${folderName} 1080p AC3-clearlogo.png`),
          'utf8',
        ),
      ).toBe('logo');
      now += 1000;
      await watcher.pollOnce();
      await watcher.waitForIdle();
      expect(listInboxItems(fixture.database)).toHaveLength(1);
      expect(listInboxItems(fixture.database)[0]?.id).toBe(item.id);
      expect(fixture.executor.listHistory()).toHaveLength(2);
      const move = fixture.executor
        .listHistory()
        .find((batch) =>
          batch.operations.some((operation) => operation.type === 'move'),
        )!;
      await fixture.executor.undoBatch(move.id);
      expect(listInboxItems(fixture.database)[0]?.videoPath).toBe(looseName);
      expect(await readFile(join(fixture.libraryRoot, looseName), 'utf8')).toBe(
        'video bytes',
      );
      expect(
        await readFile(
          join(fixture.libraryRoot, 'Amber.Coast.2004.1080p.AC3-clearlogo.png'),
          'utf8',
        ),
      ).toBe('logo');
      expect(errors).toEqual([]);
      for (const phase of ['analyzing', 'saving', 'organizing']) {
        expect(activityListener).toHaveBeenCalledWith({
          operations: [expect.objectContaining({ phase, path: looseName })],
        });
      }
      expect(inboxEvents.getActivity()).toEqual({ operations: [] });
      vi.spyOn(fixture.writer, 'refresh').mockRejectedValueOnce(
        new Error('TMDB unavailable'),
      );
      await expect(
        acceptInboxCandidate(
          {
            database: fixture.database,
            libraryRoot: fixture.libraryRoot,
            metadataWriter: fixture.writer,
            operationExecutor: fixture.executor,
            inboxEvents,
          },
          listInboxItems(fixture.database)[0]!,
          { tmdbId: 33, approved: true },
        ),
      ).rejects.toThrow('TMDB unavailable');
      expect(inboxEvents.getActivity()).toEqual({ operations: [] });
    } finally {
      await watcher.stop();
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('accepts and writes metadata for a loose video at the library root', async () => {
    const fixture = await createFixture();
    const looseName = 'Loose.Coast.2004.mkv';
    try {
      await writeFile(join(fixture.libraryRoot, looseName), 'loose video');
      const batch = await fixture.writer.refresh(
        { tmdbId: 33, videoPath: looseName },
        true,
      );

      expect(
        await readFile(
          join(fixture.libraryRoot, 'Loose.Coast.2004.nfo'),
          'utf8',
        ),
      ).toContain('<title>Amber Coast</title>');
      expect(
        await readFile(
          join(fixture.libraryRoot, 'Loose.Coast.2004-poster.jpg'),
        ),
      ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

      await fixture.executor.undoBatch(batch.batchId);
      await expect(
        readFile(join(fixture.libraryRoot, 'Loose.Coast.2004.nfo')),
      ).rejects.toThrow();
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('creates a Kodi NFO and missing artwork as one approved batch', async () => {
    const fixture = await createFixture();
    try {
      const batch = await fixture.writer.refresh(
        { tmdbId: 33, videoPath: `${folderName}/${videoName}` },
        true,
      );

      expect(batch.operations.map((operation) => operation.type)).toEqual([
        'write_nfo',
        'write_image',
        'write_image',
      ]);
      const nfo = await readFile(
        join(fixture.folder, `${folderName}.nfo`),
        'utf8',
      );
      expect(nfo).toContain('<title>Amber Coast</title>');
      expect(nfo).toContain(
        '<uniqueid type="tmdb" default="true">33</uniqueid>',
      );
      expect(
        await readFile(join(fixture.folder, `${folderName}-poster.jpg`)),
      ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(
        await readFile(join(fixture.folder, `${folderName}-fanart.jpg`)),
      ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(
        fixture.requests.filter((url) => url.includes('image.tmdb.org')),
      ).toHaveLength(2);

      await fixture.executor.undoBatch(batch.batchId);
      await expect(
        readFile(join(fixture.folder, `${folderName}.nfo`)),
      ).rejects.toThrow();
      await expect(
        readFile(join(fixture.folder, `${folderName}-poster.jpg`)),
      ).rejects.toThrow();
      expect(
        fixture.database
          .prepare(
            'SELECT tmdb_id FROM movie_metadata_state WHERE video_path = ?',
          )
          .get(`${folderName}/${videoName}`),
      ).toBeUndefined();
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('preserves existing artwork and locked NFO fields on refresh', async () => {
    const fixture = await createFixture();
    try {
      await writeFile(join(fixture.folder, 'poster.jpg'), 'user poster');
      await writeFile(join(fixture.folder, 'fanart.jpg'), 'user fanart');
      await writeFile(
        join(fixture.folder, `${folderName}.nfo`),
        '<movie><title>My title</title><custom>Keep me</custom></movie>',
      );

      const batch = await fixture.writer.refresh(
        {
          tmdbId: 33,
          videoPath: `${folderName}/${videoName}`,
          lockedFields: ['title'],
        },
        true,
      );

      expect(batch.operations).toHaveLength(1);
      expect(await readFile(join(fixture.folder, 'poster.jpg'), 'utf8')).toBe(
        'user poster',
      );
      expect(await readFile(join(fixture.folder, 'fanart.jpg'), 'utf8')).toBe(
        'user fanart',
      );
      const nfo = await readFile(
        join(fixture.folder, `${folderName}.nfo`),
        'utf8',
      );
      expect(nfo).toContain('<title>My title</title>');
      expect(nfo).toContain('<custom>Keep me</custom>');
      expect(nfo).toContain('<plot>A story.</plot>');
      expect(
        fixture.requests.filter((url) => url.includes('image.tmdb.org')),
      ).toHaveLength(0);
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('replaces artwork only when requested and restores it on undo', async () => {
    const fixture = await createFixture();
    try {
      await writeFile(join(fixture.folder, 'poster.jpg'), 'existing poster');
      const batch = await fixture.writer.refresh(
        {
          tmdbId: 33,
          videoPath: `${folderName}/${videoName}`,
          replaceArtwork: true,
        },
        true,
      );

      expect(await readFile(join(fixture.folder, 'poster.jpg'))).toEqual(
        Buffer.from([0xff, 0xd8, 0xff]),
      );
      await fixture.executor.undoBatch(batch.batchId);
      expect(await readFile(join(fixture.folder, 'poster.jpg'), 'utf8')).toBe(
        'existing poster',
      );
      await expect(
        readFile(join(fixture.folder, `${folderName}-fanart.jpg`)),
      ).rejects.toThrow();
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('preserves TMM artwork without creating duplicates and replaces it in place only on request', async () => {
    const fixture = await createFixture();
    const poster = `${folderName}-poster.jpg`;
    const fanart = `${folderName}-fanart.jpg`;
    try {
      await writeFile(join(fixture.folder, poster), 'original poster');
      await writeFile(join(fixture.folder, fanart), 'original fanart');
      const request = { tmdbId: 33, videoPath: `${folderName}/${videoName}` };
      const batch = await fixture.writer.refresh(request, true);
      expect(batch.operations).toHaveLength(1);
      expect(await readFile(join(fixture.folder, poster), 'utf8')).toBe(
        'original poster',
      );
      await expect(
        readFile(join(fixture.folder, 'poster.jpg')),
      ).rejects.toThrow();
      const replace = await fixture.writer.refresh(
        { ...request, replaceArtwork: true },
        true,
      );
      expect(await readFile(join(fixture.folder, poster))).toEqual(
        Buffer.from([0xff, 0xd8, 0xff]),
      );
      await fixture.executor.undoBatch(replace.batchId);
      expect(await readFile(join(fixture.folder, poster), 'utf8')).toBe(
        'original poster',
      );
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('refuses to replace PNG artwork with JPEG bytes', async () => {
    const fixture = await createFixture();
    const poster = `${folderName}-poster.png`;
    try {
      await writeFile(join(fixture.folder, poster), 'original poster');
      await expect(
        fixture.writer.refresh(
          {
            tmdbId: 33,
            videoPath: `${folderName}/${videoName}`,
            replaceArtwork: true,
          },
          true,
        ),
      ).rejects.toThrow('Cannot replace non-JPEG artwork');
      expect(await readFile(join(fixture.folder, poster), 'utf8')).toBe(
        'original poster',
      );
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('saves manual edits, persists locks, and respects them on refresh', async () => {
    const fixture = await createFixture();
    const videoPath = `${folderName}/${videoName}`;
    try {
      const result = await fixture.writer.edit(
        {
          tmdbId: 33,
          videoPath,
          metadata: { title: 'My title', genres: [] },
          lockedFields: ['title', 'genres'],
        },
        true,
      );
      expect(result.current.lockedFields).toEqual(['title', 'genres']);
      expect(result.current.metadata.title).toBe('My title');
      expect(
        await readFile(join(fixture.folder, `${folderName}.nfo`), 'utf8'),
      ).toContain('<title>My title</title>');

      await fixture.writer.refresh({ tmdbId: 33, videoPath }, true);
      const refreshedNfo = await readFile(
        join(fixture.folder, `${folderName}.nfo`),
        'utf8',
      );
      expect(refreshedNfo).toContain('<title>My title</title>');
      expect(refreshedNfo).not.toContain('<genre>');
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('restores metadata state when an accepted edit batch is undone', async () => {
    const fixture = await createFixture();
    const videoPath = `${folderName}/${videoName}`;
    try {
      const result = await fixture.writer.edit(
        {
          tmdbId: 33,
          videoPath,
          metadata: { title: 'My title' },
          lockedFields: ['title'],
        },
        true,
      );

      expect(
        fixture.database
          .prepare(
            'SELECT tmdb_id FROM movie_metadata_state WHERE video_path = ?',
          )
          .get(videoPath),
      ).toMatchObject({ tmdb_id: 33 });

      await fixture.executor.undoBatch(result.batch.batchId);

      expect(
        fixture.database
          .prepare(
            'SELECT tmdb_id FROM movie_metadata_state WHERE video_path = ?',
          )
          .get(videoPath),
      ).toBeUndefined();
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('requires approval and rejects unsafe video paths before contacting TMDB', async () => {
    const fixture = await createFixture();
    try {
      await expect(
        fixture.writer.refresh(
          { tmdbId: 33, videoPath: `${folderName}/${videoName}` },
          false,
        ),
      ).rejects.toThrow('Explicit approval is required');
      await expect(
        fixture.writer.edit(
          {
            tmdbId: 33,
            videoPath: `${folderName}/${videoName}`,
            metadata: { title: 'No approval' },
            lockedFields: ['title'],
          },
          false,
        ),
      ).rejects.toThrow('Explicit approval is required');
      await expect(
        fixture.writer.refresh(
          { tmdbId: 33, videoPath: '../outside.mkv' },
          true,
        ),
      ).rejects.toThrow('directly inside one movie folder');
      expect(fixture.requests).toEqual([]);
    } finally {
      fixture.database.close();
      await rm(fixture.temporaryDirectory, { recursive: true, force: true });
    }
  });
});
