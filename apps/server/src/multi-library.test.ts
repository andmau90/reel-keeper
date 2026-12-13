import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiHistoryBatch } from '@reelkeeper/shared';
import { openDatabase } from './db/connection.js';
import { InboxEventBus } from './inbox-events.js';
import { createServer } from './index.js';
import { createMultiLibraryServer } from './multi-library.js';

const MOVIE_ITEM = '54e6accf-93f0-4775-ac6d-2a840c79aa31';
const TV_ITEM = '0a0b6a1c-0e0c-4c7e-9d6f-3b1b6a8f9c11';

const batch = (id: string, createdAt: string): ApiHistoryBatch => ({
  id,
  status: 'completed',
  createdAt,
  completedAt: createdAt,
  undoneAt: null,
  errorMessage: null,
  operations: [],
});

function insertItem(
  database: ReturnType<typeof openDatabase>,
  id: string,
  path: string,
  createdAt: string,
): void {
  database
    .prepare(
      `INSERT INTO inbox_items (
         id, source_path, video_path, file_signature, stable_intervals,
         last_sampled_at, status, parsed_title, parsed_year, candidates,
         created_at, updated_at, last_seen_at
       ) VALUES (?, ?, ?, '{}', 3, ?, 'needs_review', 'Title', NULL, '[]', ?, ?, ?)`,
    )
    .run(id, path, path, Date.now(), createdAt, createdAt, createdAt);
}

async function fixture(options: { accessPassword?: string } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'reelkeeper-multi-'));
  const moviesRoot = join(root, 'movies');
  const tvRoot = join(root, 'tv');
  const movieFolder = 'Amber Coast (2004)';
  const showFolder = 'Quiet Signal';
  const episode = `${showFolder}/Season 01/Quiet.Signal.S01E01.mkv`;
  await mkdir(join(moviesRoot, movieFolder), { recursive: true });
  await writeFile(join(moviesRoot, movieFolder, 'Amber.Coast.2004.mkv'), 'a');
  await mkdir(join(tvRoot, showFolder, 'Season 01'), { recursive: true });
  await writeFile(join(tvRoot, episode), 'b');
  await writeFile(join(tvRoot, showFolder, 'poster.jpg'), 'poster');

  const moviesDatabase = openDatabase(join(root, 'data'));
  const tvDatabase = openDatabase(join(root, 'data', 'tv'));
  insertItem(
    moviesDatabase,
    MOVIE_ITEM,
    `${movieFolder}/Amber.Coast.2004.mkv`,
    '2026-01-01T00:00:00.000Z',
  );
  insertItem(tvDatabase, TV_ITEM, episode, '2026-01-02T00:00:00.000Z');
  const inboxEvents = new InboxEventBus();
  const history = (id: string, createdAt: string) => ({
    executePlan: vi.fn(),
    listHistory: () => [batch(id, createdAt)],
    undoBatch: vi.fn(),
  });
  const moviesExecutor = history(
    '11111111-1111-4111-8111-111111111111',
    '2026-02-01T00:00:00.000Z',
  );
  const tvExecutor = history(
    '22222222-2222-4222-8222-222222222222',
    '2026-03-01T00:00:00.000Z',
  );
  const server = createMultiLibraryServer({
    accessPassword: options.accessPassword,
    inboxEvents,
    primary: {
      app: createServer({
        database: moviesDatabase,
        libraryRoot: moviesRoot,
        inboxEvents,
        operationExecutor: moviesExecutor,
      }),
      database: moviesDatabase,
      libraryRoot: moviesRoot,
      operationExecutor: moviesExecutor,
    },
    secondary: {
      app: createServer({
        database: tvDatabase,
        libraryRoot: tvRoot,
        inboxEvents,
        movieDeletionEnabled: true,
      }),
      database: tvDatabase,
      libraryRoot: tvRoot,
      operationExecutor: tvExecutor,
    },
  });
  return {
    server,
    moviesRoot,
    tvRoot,
    movieFolder,
    showFolder,
    episode,
    close: async () => {
      await server.close();
      moviesDatabase.close();
      tvDatabase.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

describe('multi-library server', () => {
  it('merges inbox items and routes item requests to the owning library', async () => {
    const context = await fixture();
    try {
      const list = await context.server.inject({
        method: 'GET',
        url: '/api/inbox',
      });
      expect(list.statusCode).toBe(200);
      expect(
        list.json<{ items: Array<{ id: string }> }>().items.map((i) => i.id),
      ).toEqual([MOVIE_ITEM, TV_ITEM]);

      for (const id of [MOVIE_ITEM, TV_ITEM]) {
        const detail = await context.server.inject({
          method: 'GET',
          url: `/api/inbox/${id}`,
        });
        expect(detail.statusCode).toBe(200);
        expect(detail.json()).toMatchObject({ id });
      }
      const missing = await context.server.inject({
        method: 'GET',
        url: '/api/inbox/00000000-0000-4000-8000-000000000000',
      });
      expect(missing.statusCode).toBe(404);
    } finally {
      await context.close();
    }
  });

  it('merges the library and tags TV artwork with its library', async () => {
    const context = await fixture();
    try {
      const response = await context.server.inject({
        method: 'GET',
        url: '/api/library',
      });
      expect(response.statusCode).toBe(200);
      const library = response.json<{
        folders: Array<{ folderPath: string }>;
        series: Array<{ title: string; posterUrl: string | null }>;
      }>();
      expect(library.folders.map((folder) => folder.folderPath)).toEqual([
        context.movieFolder,
      ]);
      expect(library.series).toHaveLength(1);
      expect(library.series[0]?.posterUrl).toContain('&library=tv');

      const artwork = await context.server.inject({
        method: 'GET',
        url: library.series[0]!.posterUrl!,
      });
      expect(artwork.statusCode).toBe(200);
      expect(artwork.body).toBe('poster');

      const fallback = await context.server.inject({
        method: 'GET',
        url: `/api/library/artwork?folderPath=${encodeURIComponent(context.showFolder)}&name=poster.jpg`,
      });
      expect(fallback.statusCode).toBe(200);
    } finally {
      await context.close();
    }
  });

  it('merges history from both libraries, newest first', async () => {
    const context = await fixture();
    try {
      const response = await context.server.inject({
        method: 'GET',
        url: '/api/history',
      });
      expect(
        response
          .json<{ batches: Array<{ id: string }> }>()
          .batches.map((entry) => entry.id),
      ).toEqual([
        '22222222-2222-4222-8222-222222222222',
        '11111111-1111-4111-8111-111111111111',
      ]);
    } finally {
      await context.close();
    }
  });

  it('routes destructive path requests by where the path exists', async () => {
    const context = await fixture();
    try {
      const tvOnly = await context.server.inject({
        method: 'POST',
        url: '/api/library/movie/delete',
        payload: { videoPath: context.episode, approved: true },
      });
      // The TV library has deletion enabled but no executor in this fixture.
      expect(tvOnly.statusCode).toBe(503);

      const moviePath = `${context.movieFolder}/Amber.Coast.2004.mkv`;
      const movieOnly = await context.server.inject({
        method: 'POST',
        url: '/api/library/movie/delete',
        payload: { videoPath: moviePath, approved: true },
      });
      // The movie library has deletion disabled.
      expect(movieOnly.statusCode).toBe(403);

      await mkdir(join(context.tvRoot, context.movieFolder), {
        recursive: true,
      });
      await writeFile(
        join(context.tvRoot, context.movieFolder, 'Amber.Coast.2004.mkv'),
        'c',
      );
      const ambiguous = await context.server.inject({
        method: 'POST',
        url: '/api/library/movie/delete',
        payload: { videoPath: moviePath, approved: true },
      });
      expect(ambiguous.statusCode).toBe(409);
    } finally {
      await context.close();
    }
  });

  it('requires the access password for every endpoint but health', async () => {
    const context = await fixture({ accessPassword: 'correct horse' });
    try {
      expect(
        (await context.server.inject({ method: 'GET', url: '/api/inbox' }))
          .statusCode,
      ).toBe(401);
      expect(
        (await context.server.inject({ method: 'GET', url: '/api/health' }))
          .statusCode,
      ).toBe(200);
      const authorized = await context.server.inject({
        method: 'GET',
        url: '/api/inbox',
        headers: {
          authorization: `Basic ${Buffer.from('user:correct horse').toString('base64')}`,
        },
      });
      expect(authorized.statusCode).toBe(200);
    } finally {
      await context.close();
    }
  });
});
