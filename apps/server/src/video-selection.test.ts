import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from './db/connection.js';
import { InboxEventBus } from './inbox-events.js';
import { createServer } from './index.js';
import { OperationExecutor } from './filesystem/operation-executor.js';
import {
  LibraryWatcher,
  listInboxItems,
} from './filesystem/library-watcher.js';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'reelkeeper-selection-'));
  const root = join(directory, 'library');
  await mkdir(root);
  const database = openDatabase(join(directory, 'data'));
  const executor = new OperationExecutor(
    database,
    root,
    join(directory, 'data'),
  );
  const events = new InboxEventBus();
  let now = Date.now();
  const watcher = new LibraryWatcher({
    database,
    libraryRoot: root,
    provider: { searchMovies: async () => [] },
    pollIntervalMs: 1000,
    stablePolls: 1,
    inboxEvents: events,
    now: () => now,
    onError: () => undefined,
  });
  const folder = join(root, 'Blade Runner 2049 (2017)');
  await mkdir(folder);
  await writeFile(join(folder, 'Blade Runner 2049 (2017).mkv'), 'theatrical');
  await writeFile(join(folder, 'Blade Runner 2049 (2017).srt'), 'subs');
  for (const suffix of ['-poster.jpg', '-fanart.jpg', '.nfo']) {
    await writeFile(join(folder, `Blade Runner 2049 (2017)${suffix}`), 'x');
  }
  await writeFile(
    join(folder, 'Blade Runner 2049 (2017) Director Cut-poster.jpg'),
    'x',
  );
  await writeFile(
    join(folder, 'Blade Runner 2049 (2017) Director Cut.mkv'),
    'director',
  );
  for (let index = 0; index < 3; index += 1) {
    await watcher.pollOnce();
    await watcher.waitForIdle();
    now += 1000;
  }
  const item = listInboxItems(database).find(
    (entry) => entry.sourcePath === 'Blade Runner 2049 (2017)',
  );
  if (!item) throw new Error('Missing folder inbox item.');
  const server = createServer({
    database,
    libraryRoot: root,
    operationExecutor: executor,
    inboxEvents: events,
  });
  return {
    root,
    folder,
    item,
    server,
    async close() {
      await server.close();
      await watcher.stop();
      database.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

describe('resolving a movie folder with two videos', () => {
  it('compares the two videos with the files each one owns', async () => {
    const f = await fixture();
    try {
      expect(f.item.videoPath).toBeNull();
      const response = await f.server.inject({
        url: `/api/inbox/${f.item.id}/videos`,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        folderPath: 'Blade Runner 2049 (2017)',
        left: {
          videoPath:
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017) Director Cut.mkv',
          posterUrl: expect.stringContaining(
            encodeURIComponent(
              'Blade Runner 2049 (2017) Director Cut-poster.jpg',
            ),
          ),
          linkedFiles: [
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017) Director Cut.mkv',
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017) Director Cut-poster.jpg',
          ],
        },
        right: {
          videoPath: 'Blade Runner 2049 (2017)/Blade Runner 2049 (2017).mkv',
          posterUrl: expect.stringContaining(
            encodeURIComponent('Blade Runner 2049 (2017)-poster.jpg'),
          ),
          linkedFiles: expect.arrayContaining([
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017).mkv',
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017).srt',
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017)-poster.jpg',
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017)-fanart.jpg',
            'Blade Runner 2049 (2017)/Blade Runner 2049 (2017).nfo',
          ]),
        },
      });
    } finally {
      await f.close();
    }
  });

  it('requires approval', async () => {
    const f = await fixture();
    try {
      const response = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/videos/resolve`,
        payload: { action: 'keep_left' },
      });
      expect(response.statusCode).toBe(400);
      expect(await readdir(f.folder)).toHaveLength(7);
    } finally {
      await f.close();
    }
  });

  it('keeps the left video and trashes the right one with its files', async () => {
    const f = await fixture();
    try {
      const response = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/videos/resolve`,
        payload: { action: 'keep_left', approved: true },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect((await readdir(f.folder)).sort()).toEqual([
        'Blade Runner 2049 (2017) Director Cut-poster.jpg',
        'Blade Runner 2049 (2017) Director Cut.mkv',
      ]);
      expect(await readdir(join(f.root, '.reelkeeper-trash'))).toHaveLength(5);
    } finally {
      await f.close();
    }
  });

  it('keeps the right video and trashes the left one', async () => {
    const f = await fixture();
    try {
      const response = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/videos/resolve`,
        payload: { action: 'keep_right', approved: true },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect((await readdir(f.folder)).sort()).toEqual([
        'Blade Runner 2049 (2017)-fanart.jpg',
        'Blade Runner 2049 (2017)-poster.jpg',
        'Blade Runner 2049 (2017).mkv',
        'Blade Runner 2049 (2017).nfo',
        'Blade Runner 2049 (2017).srt',
      ]);
    } finally {
      await f.close();
    }
  });

  it('splits the right video into a new sibling folder', async () => {
    const f = await fixture();
    try {
      const response = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/videos/resolve`,
        payload: { action: 'split', approved: true },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().newFolderPath).toBe(
        'Blade Runner 2049 (2017) (2)',
      );
      expect((await readdir(f.folder)).sort()).toEqual([
        'Blade Runner 2049 (2017) Director Cut-poster.jpg',
        'Blade Runner 2049 (2017) Director Cut.mkv',
      ]);
      expect(
        (await readdir(join(f.root, 'Blade Runner 2049 (2017) (2)'))).sort(),
      ).toEqual([
        'Blade Runner 2049 (2017)-fanart.jpg',
        'Blade Runner 2049 (2017)-poster.jpg',
        'Blade Runner 2049 (2017).mkv',
        'Blade Runner 2049 (2017).nfo',
        'Blade Runner 2049 (2017).srt',
      ]);
    } finally {
      await f.close();
    }
  });

  it('rejects an item that is not a multi-video folder', async () => {
    const f = await fixture();
    try {
      await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/videos/resolve`,
        payload: { action: 'keep_left', approved: true },
      });
      const again = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${f.item.id}/videos/resolve`,
        payload: { action: 'keep_left', approved: true },
      });
      expect(again.statusCode).toBe(409);
    } finally {
      await f.close();
    }
  });
});
