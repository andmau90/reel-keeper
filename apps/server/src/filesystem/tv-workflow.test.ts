import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from '../db/connection.js';
import { TmdbClient } from '../tmdb-client.js';
import { InboxEventBus } from '../inbox-events.js';
import { acceptInboxCandidate, createServer } from '../index.js';
import { OperationExecutor } from './operation-executor.js';
import { MovieMetadataWriter } from './metadata-writer.js';
import { LibraryWatcher, listInboxItems } from './library-watcher.js';
import { ApiLibraryResponseSchema } from '@reelkeeper/shared';

async function fixture(automatic = true) {
  const directory = await mkdtemp(join(tmpdir(), 'reelkeeper-tv-'));
  const root = join(directory, 'library');
  await mkdir(root);
  const database = openDatabase(join(directory, 'data'));
  const requests: string[] = [];
  const tmdb = new TmdbClient({
    accessToken: 'test-token',
    fetcher: async (input) => {
      const url = new URL(String(input));
      requests.push(String(url));
      if (url.hostname === 'image.tmdb.org')
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          headers: { 'content-type': 'image/jpeg' },
        });
      if (url.pathname === '/3/search/tv')
        return Response.json({
          results: [
            {
              id: 33,
              name: 'Quiet Signal',
              original_name: 'Quiet Signal',
              first_air_date: '2020-01-01',
              overview: 'A series.',
            },
          ],
        });
      const match = /\/season\/(\d+)(?:\/episode\/(\d+))?/.exec(url.pathname);
      const season = Number(match?.[1] ?? 1);
      const episode = match?.[2] ? Number(match[2]) : null;
      return Response.json({
        id: episode ? 1000 + season * 100 + episode : match ? 100 + season : 33,
        name: episode
          ? `Episode ${episode}`
          : match
            ? `Season ${season}`
            : 'Quiet Signal',
        original_name: 'Quiet Signal',
        overview: episode ? 'An episode plot.' : 'A series.',
        first_air_date: '2020-01-01',
        air_date: '2020-01-02',
        season_number: season,
        ...(episode ? { episode_number: episode } : {}),
        runtime: 45,
        poster_path: '/poster.jpg',
        backdrop_path: '/fanart.jpg',
        still_path: episode ? '/still.jpg' : null,
        genres: [{ id: 18, name: 'Drama' }],
        credits: { crew: [{ name: 'Director', job: 'Director' }], cast: [] },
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
  const errors: Error[] = [];
  const options = {
    database,
    libraryRoot: root,
    metadataWriter: writer,
    operationExecutor: executor,
    inboxEvents: events,
  };
  let now = Date.now();
  const watcher = new LibraryWatcher({
    database,
    libraryRoot: root,
    provider: tmdb,
    pollIntervalMs: 1000,
    stablePolls: 1,
    inboxEvents: events,
    onInboxItemUpdated: (item) => events.publish(item),
    now: () => now,
    onError: (error) => errors.push(error),
    ...(automatic
      ? {
          acceptCandidate: async (item, tmdbId) => {
            await acceptInboxCandidate(options, item, {
              tmdbId,
              approved: true,
            });
          },
        }
      : {}),
  });
  const server = createServer({ ...options, searchProvider: tmdb });
  return {
    directory,
    root,
    database,
    executor,
    writer,
    watcher,
    server,
    options,
    errors,
    requests,
    events,
    async poll() {
      await watcher.pollOnce();
      await watcher.waitForIdle();
      now += 1000;
    },
    async close() {
      await watcher.stop();
      await server.close();
      database.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

describe('TV series workflow', () => {
  it('refuses symlinked destination series folders without touching the target', async () => {
    const f = await fixture();
    try {
      const outside = join(f.directory, 'outside');
      await mkdir(outside);
      await writeFile(join(outside, 'marker.txt'), 'untouched');
      await symlink(outside, join(f.root, 'Quiet Signal (2020)'), 'junction');
      const source = 'Quiet.Signal.S01E01.mkv';
      await writeFile(join(f.root, source), 'video');
      await f.poll();
      await f.poll();
      expect(f.errors).toHaveLength(1);
      expect(f.errors[0]?.message).toContain('Unsafe library path');
      expect(await readdir(outside)).toEqual(['marker.txt']);
      expect(await readFile(join(f.root, source), 'utf8')).toBe('video');
    } finally {
      await f.close();
    }
  });

  it('recognizes multiple episodes, groups seasons, writes Kodi metadata and artwork, and undoes each episode', async () => {
    const f = await fixture();
    try {
      await mkdir(join(f.root, 'Incoming'));
      await writeFile(
        join(f.root, 'Incoming', 'Quiet.Signal.S01E01.mkv'),
        'first video',
      );
      await writeFile(
        join(f.root, 'Incoming', 'Quiet.Signal.S01E01.it.srt'),
        'subtitle',
      );
      await writeFile(
        join(f.root, 'Incoming', 'Quiet.Signal.S01E01-clearlogo.png'),
        'logo',
      );
      await writeFile(
        join(f.root, 'Incoming', 'Quiet.Signal.S01E02.mkv'),
        'second video',
      );
      await writeFile(join(f.root, 'Quiet.Signal.S00E01.mkv'), 'special');
      await f.poll();
      await f.poll();
      expect(f.errors).toEqual([]);
      const items = listInboxItems(f.database);
      expect(items).toHaveLength(3);
      expect(
        items.every((item) => item.accepted && item.mediaType === 'episode'),
      ).toBe(true);
      const firstPath =
        'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E01.mkv';
      expect(await readFile(join(f.root, firstPath), 'utf8')).toBe(
        'first video',
      );
      expect(
        await readFile(
          join(f.root, firstPath.replace('.mkv', '.it.srt')),
          'utf8',
        ),
      ).toBe('subtitle');
      expect(
        await readFile(
          join(f.root, firstPath.replace('.mkv', '-clearlogo.png')),
          'utf8',
        ),
      ).toBe('logo');
      const nfo = await readFile(
        join(f.root, firstPath.replace('.mkv', '.nfo')),
        'utf8',
      );
      expect(nfo).toContain('<episodedetails>');
      expect(nfo).toContain('<season>1</season>');
      expect(nfo).toContain('<episode>1</episode>');
      expect(nfo).toContain('<aired>2020-01-02</aired>');
      expect(nfo).toContain(
        '<uniqueid type="tmdb" default="true">1101</uniqueid>',
      );
      expect(
        await readFile(
          join(f.root, 'Quiet Signal (2020)', 'tvshow.nfo'),
          'utf8',
        ),
      ).toContain('<tvshow>');
      expect(
        await readFile(
          join(f.root, 'Quiet Signal (2020)', 'Season 01', 'season.nfo'),
          'utf8',
        ),
      ).toContain('<season>');
      expect(
        await readFile(join(f.root, firstPath.replace('.mkv', '-thumb.jpg'))),
      ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(await readdir(join(f.root, 'Quiet Signal (2020)'))).toEqual(
        expect.arrayContaining([
          'Season 00',
          'Season 01',
          'poster.jpg',
          'fanart.jpg',
          'tvshow.nfo',
        ]),
      );
      const history = f.executor.listHistory();
      expect(history).toHaveLength(3);
      await expect(f.executor.undoBatch(history.at(-1)!.id)).rejects.toThrow(
        'Undo newer episodes',
      );
      expect(
        await readFile(
          join(f.root, 'Quiet Signal (2020)', 'tvshow.nfo'),
          'utf8',
        ),
      ).toContain('<tvshow>');
      await f.poll();
      expect(
        listInboxItems(f.database)
          .map((item) => item.id)
          .sort(),
      ).toEqual(items.map((item) => item.id).sort());
      expect(f.executor.listHistory()).toHaveLength(3);
      const response = await f.server.inject({
        method: 'GET',
        url: '/api/library',
      });
      expect(response.statusCode).toBe(200);
      const library = ApiLibraryResponseSchema.parse(response.json());
      expect(library.folders).toEqual([]);
      expect(library.looseFiles).toEqual([]);
      expect(library.series).toHaveLength(1);
      expect(
        library.series[0]?.seasons.map((season) => [
          season.season,
          season.episodes.length,
        ]),
      ).toEqual([
        [0, 1],
        [1, 2],
      ]);
      const listedFirstEpisode = library.series[0]?.seasons
        .flatMap((season) => season.episodes)
        .find((episode) => episode.videoPath === firstPath);
      expect(listedFirstEpisode?.companions).toEqual(
        expect.arrayContaining([
          firstPath.replace('.mkv', '.nfo'),
          firstPath.replace('.mkv', '.it.srt'),
          firstPath.replace('.mkv', '-thumb.jpg'),
        ]),
      );
      const first = items.find(
        (item) => item.episode === 1 && item.season === 1,
      )!;
      const edit = await f.server.inject({
        method: 'PUT',
        url: `/api/inbox/${first.id}/metadata`,
        payload: {
          tmdbId: 33,
          metadata: { title: 'Edited episode' },
          lockedFields: ['title'],
          approved: true,
        },
      });
      expect(edit.statusCode).toBe(200);
      const editedNfo = await readFile(
        join(f.root, firstPath.replace('.mkv', '.nfo')),
        'utf8',
      );
      expect(editedNfo).toContain('<episodedetails>');
      expect(editedNfo).toContain('<title>Edited episode</title>');
      expect(editedNfo).toContain('<episode>1</episode>');
      await f.executor.undoBatch(edit.json().batchId);
      expect((await f.writer.read(firstPath)).metadata.title).toBe('Episode 1');
      for (const batch of history) await f.executor.undoBatch(batch.id);
      expect(
        await readFile(
          join(f.root, 'Incoming', 'Quiet.Signal.S01E01.mkv'),
          'utf8',
        ),
      ).toBe('first video');
      expect(
        await readFile(join(f.root, 'Quiet.Signal.S00E01.mkv'), 'utf8'),
      ).toBe('special');
      expect(listInboxItems(f.database).every((item) => !item.accepted)).toBe(
        true,
      );
      expect(
        f.database.prepare('SELECT * FROM movie_metadata_state').all(),
      ).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it('supports manual matching and accepting an episode already in a season directory', async () => {
    const f = await fixture(false);
    try {
      const original = 'Quiet Signal/Season 02/S02E03.mkv';
      await mkdir(join(f.root, 'Quiet Signal', 'Season 02'), {
        recursive: true,
      });
      await writeFile(join(f.root, original), 'episode');
      await f.poll();
      await f.poll();
      const item = listInboxItems(f.database)[0]!;
      expect(item).toMatchObject({
        mediaType: 'episode',
        season: 2,
        episode: 3,
        parsedTitle: 'Quiet Signal',
        accepted: false,
      });
      const response = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${item.id}/accept`,
        payload: { tmdbId: 33, approved: true },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        moveStatus: 'moved',
        moveBatchId: null,
        current: { tmdbId: 33 },
      });
      await f.poll();
      expect(listInboxItems(f.database)).toHaveLength(1);
      expect(listInboxItems(f.database)[0]?.accepted).toBe(true);
      const rematch = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${item.id}/rematch`,
      });
      expect(rematch.statusCode).toBe(200);
      expect(rematch.json()).toMatchObject({
        mediaType: 'episode',
        season: 2,
        episode: 3,
        accepted: true,
      });
      f.database
        .prepare("UPDATE inbox_items SET candidates = '[]' WHERE id = ?")
        .run(item.id);
      const edit = await f.server.inject({
        method: 'PUT',
        url: `/api/inbox/${item.id}/metadata`,
        payload: {
          tmdbId: 33,
          metadata: { plot: 'Retained show identity' },
          lockedFields: ['plot'],
          approved: true,
        },
      });
      expect(edit.statusCode).toBe(200);
      expect(edit.json().current.tmdbId).toBe(33);
    } finally {
      await f.close();
    }
  });

  it('leaves collisions visible without writing metadata or changing either video', async () => {
    const f = await fixture();
    try {
      const original = 'Quiet.Signal.S01E01.mkv';
      const target =
        'Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E01.mkv';
      await mkdir(join(f.root, 'Quiet Signal (2020)', 'Season 01'), {
        recursive: true,
      });
      await writeFile(join(f.root, original), 'new copy');
      await writeFile(join(f.root, target), 'existing copy');
      await f.poll();
      await f.poll();
      expect(
        listInboxItems(f.database).find((item) => item.sourcePath === original),
      ).toMatchObject({ status: 'error', accepted: false });
      expect(await readFile(join(f.root, original), 'utf8')).toBe('new copy');
      expect(await readFile(join(f.root, target), 'utf8')).toBe(
        'existing copy',
      );
      expect(f.errors).toHaveLength(1);
      await f.poll();
      expect(f.errors).toHaveLength(1);
      const item = listInboxItems(f.database).find(
        (row) => row.sourcePath === original,
      )!;
      const manual = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${item.id}/accept`,
        payload: { tmdbId: 33, approved: true },
      });
      expect(manual.statusCode).toBe(409);
      expect(manual.json().error).toContain('destination_exists');
      expect(manual.json().code).toBe('destination_exists');
    } finally {
      await f.close();
    }
  });

  it('compares and replaces an existing episode, moving its linked files to the trash', async () => {
    const f = await fixture();
    try {
      const original = 'Quiet.Signal.S01E01.mkv';
      const season = 'Quiet Signal (2020)/Season 01';
      const stem = `${season}/Quiet Signal (2020) - S01E01`;
      await mkdir(join(f.root, season), { recursive: true });
      await writeFile(join(f.root, original), 'new copy');
      await writeFile(join(f.root, `${stem}.mkv`), 'existing copy');
      await writeFile(join(f.root, `${stem}.nfo`), '<episodedetails />');
      await f.poll();
      await f.poll();
      const item = listInboxItems(f.database).find(
        (row) => row.sourcePath === original,
      )!;

      const preview = await f.server.inject({
        url: `/api/inbox/${item.id}/replacement?tmdbId=33`,
      });
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json()).toMatchObject({
        mediaType: 'episode',
        existing: {
          videoPath: `${stem}.mkv`,
          linkedFiles: [`${stem}.mkv`, `${stem}.nfo`],
          file: { sizeBytes: 'existing copy'.length },
        },
        incoming: {
          videoPath: original,
          file: { sizeBytes: 'new copy'.length },
        },
      });

      const replaced = await f.server.inject({
        method: 'POST',
        url: `/api/inbox/${item.id}/accept`,
        payload: { tmdbId: 33, approved: true, replaceExisting: true },
      });
      expect(replaced.statusCode, replaced.body).toBe(200);
      expect(await readFile(join(f.root, `${stem}.mkv`), 'utf8')).toBe(
        'new copy',
      );
      const trash = join(f.root, '.reelkeeper-trash');
      const trashed = await readdir(trash);
      expect(trashed).toHaveLength(2);
      const contents = await Promise.all(
        trashed.map((name) => readFile(join(trash, name), 'utf8')),
      );
      expect(contents).toContain('existing copy');
      expect(
        listInboxItems(f.database).filter(
          (row) => row.videoPath === `${stem}.mkv`,
        ),
      ).toHaveLength(1);
    } finally {
      await f.close();
    }
  });

  it('invalidates legacy movie recognition for TV filenames instead of reusing movie TMDB IDs', async () => {
    const f = await fixture(false);
    try {
      const source = 'Quiet.Signal.2020.S01E01.mkv';
      await writeFile(join(f.root, source), 'episode');
      await f.poll();
      const item = listInboxItems(f.database)[0]!;
      f.database
        .prepare(
          "UPDATE inbox_items SET media_type='movie', status='candidates_found', candidates=? WHERE id=?",
        )
        .run(
          JSON.stringify([
            {
              candidate: { id: 999, title: 'Wrong movie', year: 2020 },
              score: 100,
              titleScore: 100,
              yearMatch: 'exact',
            },
          ]),
          item.id,
        );
      f.database
        .prepare(
          'INSERT INTO movie_metadata_state(video_path,tmdb_id,updated_at) VALUES (?,999,?)',
        )
        .run(source, new Date().toISOString());
      expect(listInboxItems(f.database)[0]?.accepted).toBe(false);
      await f.poll();
      await f.poll();
      expect(listInboxItems(f.database)[0]?.candidates[0]?.candidate.id).toBe(
        33,
      );
      expect(listInboxItems(f.database)[0]?.accepted).toBe(false);
    } finally {
      await f.close();
    }
  });

  it('rolls back episode moves, shared NFOs and artwork when metadata state cannot be saved', async () => {
    const f = await fixture();
    try {
      const source = 'Quiet.Signal.S01E01.mkv';
      await writeFile(join(f.root, source), 'original');
      await writeFile(join(f.root, 'Quiet.Signal.S01E01.en.srt'), 'subtitle');
      f.database
        .exec(`CREATE TRIGGER reject_episode_state BEFORE INSERT ON movie_metadata_state
        WHEN NEW.media_type = 'episode' BEGIN SELECT RAISE(FAIL, 'State storage failed'); END;`);
      await f.poll();
      await f.poll();
      expect(f.errors).toHaveLength(1);
      expect(f.errors[0]?.message).toContain('State storage failed');
      expect(await readFile(join(f.root, source), 'utf8')).toBe('original');
      expect((await readdir(f.root)).sort()).toEqual(
        ['Quiet.Signal.S01E01.en.srt', source].sort(),
      );
      expect(listInboxItems(f.database)[0]).toMatchObject({
        status: 'error',
        accepted: false,
        videoPath: source,
      });
      expect(
        f.database.prepare('SELECT * FROM metadata_state_history').all(),
      ).toEqual([]);
      expect(f.events.getActivity()).toEqual({ operations: [] });
    } finally {
      await f.close();
    }
  });
});
