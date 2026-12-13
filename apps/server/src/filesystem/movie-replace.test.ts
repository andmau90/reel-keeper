import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../db/connection.js';
import { TmdbClient } from '../tmdb-client.js';
import { InboxEventBus } from '../inbox-events.js';
import { createServer } from '../index.js';
import { OperationExecutor } from './operation-executor.js';
import { MovieMetadataWriter } from './metadata-writer.js';
import { LibraryWatcher, listInboxItems } from './library-watcher.js';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'reelkeeper-replace-'));
  const root = join(directory, 'library');
  await mkdir(root);
  const database = openDatabase(join(directory, 'data'));
  const behavior = { failDetails: false };
  const tmdb = new TmdbClient({
    accessToken: 'test-token',
    fetcher: async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'image.tmdb.org')
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          headers: { 'content-type': 'image/jpeg' },
        });
      if (url.pathname === '/3/search/movie')
        return Response.json({
          results: [
            {
              id: 44,
              title: 'Amber Coast',
              original_title: 'Amber Coast',
              release_date: '2004-05-01',
              overview: 'A movie.',
            },
          ],
        });
      if (behavior.failDetails) throw new Error('TMDB unavailable');
      return Response.json({
        id: 44,
        title: 'Amber Coast',
        original_title: 'Amber Coast',
        overview: 'A movie.',
        release_date: '2004-05-01',
        runtime: 100,
        poster_path: '/poster.jpg',
        backdrop_path: '/fanart.jpg',
        genres: [{ id: 18, name: 'Drama' }],
        credits: { crew: [], cast: [] },
      });
    },
  });
  const executor = new OperationExecutor(
    database,
    root,
    join(directory, 'data'),
  );
  const writer = new MovieMetadataWriter(database, root, tmdb, executor);
  const events = new InboxEventBus();
  let now = Date.now();
  const watcher = new LibraryWatcher({
    database,
    libraryRoot: root,
    provider: tmdb,
    pollIntervalMs: 1000,
    stablePolls: 1,
    inboxEvents: events,
    now: () => now,
    onError: () => undefined,
  });
  const create = (movieDeletionEnabled: boolean) =>
    createServer({
      database,
      libraryRoot: root,
      metadataWriter: writer,
      operationExecutor: executor,
      inboxEvents: events,
      searchProvider: tmdb,
      movieDeletionEnabled,
    });
  const oldFolder = join(root, 'Amber Coast (2004)');
  await mkdir(oldFolder);
  await writeFile(join(oldFolder, 'Amber Coast (2004).mkv'), 'old copy');
  await writeFile(join(oldFolder, 'Amber Coast (2004).nfo'), '<movie />');
  await writeFile(join(root, 'Amber.Coast.2004.mkv'), 'new copy');
  for (let index = 0; index < 3; index += 1) {
    await watcher.pollOnce();
    await watcher.waitForIdle();
    now += 1000;
  }
  const item = listInboxItems(database).find(
    (entry) => entry.sourcePath === 'Amber.Coast.2004.mkv',
  );
  if (!item) throw new Error('Missing new-copy inbox item.');
  return {
    root,
    oldFolder,
    item,
    behavior,
    create,
    async close() {
      await watcher.stop();
      database.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

describe('replacing an existing movie on acceptance', () => {
  it('refuses to replace without a request and allows it when deletion is disabled', async () => {
    const f = await fixture();
    const open = f.create(true);
    const gated = f.create(false);
    try {
      const url = `/api/inbox/${f.item.id}/accept`;
      const conflict = await open.inject({
        method: 'POST',
        url,
        payload: { tmdbId: 44, approved: true },
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().code).toBe('destination_exists');
      const replaced = await gated.inject({
        method: 'POST',
        url,
        payload: { tmdbId: 44, approved: true, replaceExisting: true },
      });
      expect(replaced.statusCode).toBe(200);
      expect(
        await readFile(join(f.oldFolder, 'Amber Coast (2004).mkv'), 'utf8'),
      ).toBe('new copy');
    } finally {
      await open.close();
      await gated.close();
      await f.close();
    }
  });

  it('moves the old movie to the trash and places the new copy', async () => {
    const f = await fixture();
    const server = f.create(true);
    try {
      const response = await server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/accept`,
        payload: { tmdbId: 44, approved: true, replaceExisting: true },
      });
      expect(response.statusCode, response.body).toBe(200);
      const folder = await readdir(f.oldFolder);
      const video = folder.find((name) => name.endsWith('.mkv'));
      expect(video).toBeDefined();
      expect(await readFile(join(f.oldFolder, video ?? ''), 'utf8')).toBe(
        'new copy',
      );
      const trash = join(f.root, '.reelkeeper-trash');
      const [trashed] = await readdir(trash);
      expect(await readdir(join(trash, trashed ?? ''))).toContain(
        'Amber Coast (2004).mkv',
      );
      const history = await server.inject({ url: '/api/history' });
      expect(history.json().batches.length).toBeGreaterThanOrEqual(3);
    } finally {
      await server.close();
      await f.close();
    }
  });

  it('compares the existing and incoming movie before replacing', async () => {
    const f = await fixture();
    const server = f.create(true);
    try {
      const preview = await server.inject({
        url: `/api/inbox/${f.item.id}/replacement?tmdbId=44`,
      });
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json()).toMatchObject({
        mediaType: 'movie',
        existing: {
          videoPath: 'Amber Coast (2004)/Amber Coast (2004).mkv',
          file: {
            sizeBytes: 'old copy'.length,
            analysis: 'unsupported_container',
          },
        },
        incoming: {
          videoPath: 'Amber.Coast.2004.mkv',
          title: 'Amber Coast',
          file: { sizeBytes: 'new copy'.length },
        },
      });
      const info = await server.inject({
        url: `/api/library/video-info?videoPath=${encodeURIComponent('Amber.Coast.2004.mkv')}`,
      });
      expect(info.statusCode).toBe(200);
      expect(info.json()).toMatchObject({
        fileName: 'Amber.Coast.2004.mkv',
        container: 'MKV',
      });
      const unsafe = await server.inject({
        url: `/api/library/video-info?videoPath=${encodeURIComponent('../secret.mkv')}`,
      });
      expect(unsafe.statusCode).toBe(400);
      const missing = await server.inject({
        url: `/api/library/video-info?videoPath=${encodeURIComponent('Nope.mkv')}`,
      });
      expect(missing.statusCode).toBe(404);
    } finally {
      await server.close();
      await f.close();
    }
  });

  it('restores the old movie when acceptance fails after trashing it', async () => {
    const f = await fixture();
    const server = f.create(true);
    try {
      f.behavior.failDetails = true;
      const response = await server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/accept`,
        payload: { tmdbId: 44, approved: true, replaceExisting: true },
      });
      expect(response.statusCode).toBe(500);
      const history = await server.inject({ url: '/api/history' });
      expect(
        history
          .json()
          .batches.some(
            (batch: { status: string }) => batch.status === 'undone',
          ),
      ).toBe(true);
      expect(
        await readFile(join(f.oldFolder, 'Amber Coast (2004).mkv'), 'utf8'),
      ).toBe('old copy');
      expect(await readFile(join(f.root, 'Amber.Coast.2004.mkv'), 'utf8')).toBe(
        'new copy',
      );
    } finally {
      await server.close();
      await f.close();
    }
  });
});
