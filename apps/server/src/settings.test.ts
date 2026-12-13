import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiSettingsResponseSchema } from '@reelkeeper/shared';
import { openDatabase, type SqliteDatabase } from './db/connection.js';
import { createServer } from './index.js';
import { loadRuntimeSettings, ServerSettings } from './settings.js';

describe('persistent server settings', () => {
  let temporaryDirectory: string;
  let database: SqliteDatabase;
  let environment: NodeJS.ProcessEnv;
  let settings: ServerSettings;
  let libraryRoot: string;
  let otherLibrary: string;
  let dataDirectory: string;

  beforeEach(() => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'reelkeeper-settings-'));
    libraryRoot = join(temporaryDirectory, 'movies');
    otherLibrary = join(temporaryDirectory, 'other-movies');
    dataDirectory = join(temporaryDirectory, 'data');
    mkdirSync(libraryRoot);
    mkdirSync(otherLibrary);
    environment = {
      MOVIE_LIBRARY_ROOT: libraryRoot,
      REELKEEPER_DATA_DIR: dataDirectory,
      TMDB_ACCESS_TOKEN: 'synthetic-original-token',
      WATCHER_POLL_INTERVAL_SECONDS: '5',
      WATCHER_STABILITY_SECONDS: '15',
    };
    database = openDatabase(dataDirectory);
    settings = new ServerSettings(database, loadRuntimeSettings(environment));
  });

  afterEach(() => {
    database.close();
    rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const recordHistory = () => {
    database
      .prepare(
        "INSERT INTO operation_batches (id, status, created_at) VALUES ('old-batch', 'completed', ?)",
      )
      .run(new Date().toISOString());
  };

  it('returns redacted active and saved settings with no pending restart', () => {
    const response = ApiSettingsResponseSchema.parse(settings.get());
    expect(response).toMatchObject({
      active: {
        libraryRoot,
        pollIntervalSeconds: 5,
        stabilitySeconds: 15,
        tmdbTokenConfigured: true,
      },
      saved: {
        libraryRoot,
        pollIntervalSeconds: 5,
        stabilitySeconds: 15,
        tmdbTokenConfigured: true,
      },
      restartRequired: false,
      tokenChangePending: false,
      canChangeLibrary: true,
      dataDirectory,
      listenHost: '127.0.0.1',
      listenPort: 3000,
    });
    expect(JSON.stringify(response)).not.toContain('synthetic-original-token');
  });

  it('persists changes atomically and applies them only when constructing a new runtime', () => {
    const response = settings.update({
      libraryRoot: otherLibrary,
      pollIntervalSeconds: 4,
      stabilitySeconds: 10,
      tmdbAccessToken: 'synthetic-replacement-token',
      approved: true,
    });
    expect(response.active.libraryRoot).toBe(libraryRoot);
    expect(response.active.pollIntervalSeconds).toBe(5);
    expect(response.saved).toMatchObject({
      libraryRoot: otherLibrary,
      pollIntervalSeconds: 4,
      stabilitySeconds: 10,
    });
    expect(response.restartRequired).toBe(true);
    expect(response.tokenChangePending).toBe(true);
    expect(JSON.stringify(response)).not.toContain(
      'synthetic-replacement-token',
    );
    const filename = join(dataDirectory, 'runtime-settings.json');
    expect(JSON.parse(readFileSync(filename, 'utf8'))).toMatchObject({
      tmdbAccessToken: 'synthetic-replacement-token',
    });
    if (process.platform !== 'win32') {
      expect(statSync(filename).mode & 0o777).toBe(0o600);
    }

    const runtime = loadRuntimeSettings(environment);
    expect(runtime.config.libraryRoot).toBe(otherLibrary);
    expect(runtime.config.watcherPollIntervalMs).toBe(4000);
    expect(runtime.config.watcherStablePolls).toBe(3);
    expect(runtime.accessToken).toBe('synthetic-replacement-token');
    const restarted = new ServerSettings(database, runtime);
    expect(restarted.get().restartRequired).toBe(false);
    expect(restarted.get().tokenChangePending).toBe(false);
  });

  it('saves a separate TV root and treats the movie root as shared', () => {
    const tvRoot = join(temporaryDirectory, 'series');
    mkdirSync(tvRoot);
    const request = {
      libraryRoot,
      pollIntervalSeconds: 5,
      stabilitySeconds: 15,
      approved: true,
    } as const;
    const saved = settings.update({ ...request, tvLibraryRoot: tvRoot });
    expect(saved.saved.tvLibraryRoot).toBe(tvRoot);
    expect(saved.active.tvLibraryRoot).toBe('');
    expect(saved.restartRequired).toBe(true);

    const runtime = loadRuntimeSettings(environment);
    expect(runtime.config.tvLibraryRoot).toBe(tvRoot);
    const tvDatabase = openDatabase(join(dataDirectory, 'tv'));
    try {
      const restarted = new ServerSettings(database, runtime, tvDatabase);
      expect(restarted.get()).toMatchObject({
        restartRequired: false,
        active: { tvLibraryRoot: tvRoot },
        canChangeTvLibrary: true,
      });
      expect(
        restarted.update({ ...request, tvLibraryRoot: libraryRoot }).saved
          .tvLibraryRoot,
      ).toBe('');
      tvDatabase
        .prepare(
          "INSERT INTO operation_batches (id, status, created_at) VALUES ('tv-batch', 'completed', ?)",
        )
        .run(new Date().toISOString());
      expect(() =>
        restarted.update({ ...request, tvLibraryRoot: otherLibrary }),
      ).toThrow('serie TV');
    } finally {
      tvDatabase.close();
    }
  });

  it('rejects a TV root that overlaps the movie root', () => {
    const nested = join(libraryRoot, 'series');
    mkdirSync(nested);
    expect(() =>
      settings.update({
        libraryRoot,
        tvLibraryRoot: nested,
        pollIntervalSeconds: 5,
        stabilitySeconds: 15,
        approved: true,
      }),
    ).toThrow('separate');
  });

  it('preserves a saved replacement token when subsequent updates omit it', () => {
    const request = {
      libraryRoot,
      pollIntervalSeconds: 5,
      stabilitySeconds: 15,
      approved: true,
    } as const;
    settings.update({ ...request, tmdbAccessToken: 'synthetic-new-token' });
    settings.update({ ...request, pollIntervalSeconds: 8 });
    expect(loadRuntimeSettings(environment).accessToken).toBe(
      'synthetic-new-token',
    );
    expect(settings.get().tokenChangePending).toBe(true);
  });

  it('does not copy an environment token into the overrides file', () => {
    settings.update({
      libraryRoot,
      pollIntervalSeconds: 5,
      stabilitySeconds: 15,
      approved: true,
    });

    expect(
      readFileSync(join(dataDirectory, 'runtime-settings.json'), 'utf8'),
    ).not.toContain('synthetic-original-token');
    expect(settings.get().restartRequired).toBe(false);
  });

  it('reports persistence failures and removes its temporary credential file', () => {
    mkdirSync(join(dataDirectory, 'runtime-settings.json'));
    expect(() =>
      settings.update({
        libraryRoot,
        pollIntervalSeconds: 8,
        stabilitySeconds: 15,
        tmdbAccessToken: 'synthetic-unsaved-token',
        approved: true,
      }),
    ).toThrow('Impossibile salvare');
    expect(settings.get().restartRequired).toBe(false);
    expect(
      readdirSync(dataDirectory).filter((name) =>
        name.startsWith('.runtime-settings-'),
      ),
    ).toEqual([]);
  });

  it('blocks library changes with history but still permits timing updates', () => {
    recordHistory();
    expect(settings.get().canChangeLibrary).toBe(false);
    expect(() =>
      settings.update({
        libraryRoot: otherLibrary,
        pollIntervalSeconds: 5,
        stabilitySeconds: 15,
        approved: true,
      }),
    ).toThrow('cartella dati separata');
    expect(existsSync(join(dataDirectory, 'runtime-settings.json'))).toBe(
      false,
    );
    expect(
      settings.update({
        libraryRoot,
        pollIntervalSeconds: 10,
        stabilitySeconds: 15,
        approved: true,
      }).saved.pollIntervalSeconds,
    ).toBe(10);
  });

  it('rechecks library ownership at restart if the old watcher records data after saving', () => {
    settings.update({
      libraryRoot: otherLibrary,
      pollIntervalSeconds: 5,
      stabilitySeconds: 15,
      approved: true,
    });
    recordHistory();
    expect(
      () => new ServerSettings(database, loadRuntimeSettings(environment)),
    ).toThrow('non corrisponde al database');
    // The running process can cancel the pending switch without deleting history.
    settings.update({
      libraryRoot,
      pollIntervalSeconds: 5,
      stabilitySeconds: 15,
      approved: true,
    });
    expect(
      new ServerSettings(database, loadRuntimeSettings(environment)).get()
        .restartRequired,
    ).toBe(false);
  });

  it('also prevents changing the environment root behind a populated database', () => {
    recordHistory();
    expect(
      () =>
        new ServerSettings(
          database,
          loadRuntimeSettings({
            ...environment,
            MOVIE_LIBRARY_ROOT: otherLibrary,
          }),
        ),
    ).toThrow('non corrisponde al database');
  });

  it.each(['relative-path', 'missing', 'data', 'parent', 'file', 'symlink'])(
    'rejects unsafe or inaccessible library paths (%s)',
    (kind) => {
      const file = join(temporaryDirectory, 'video.mkv');
      writeFileSync(file, 'synthetic');
      const link = join(temporaryDirectory, 'linked-library');
      if (kind === 'symlink') symlinkSync(otherLibrary, link, 'junction');
      const paths: Record<string, string> = {
        'relative-path': 'movies',
        missing: join(temporaryDirectory, 'missing'),
        data: dataDirectory,
        parent: temporaryDirectory,
        file,
        symlink: link,
      };
      expect(() =>
        settings.update({
          libraryRoot: paths[kind],
          pollIntervalSeconds: 5,
          stabilitySeconds: 15,
          approved: true,
        }),
      ).toThrow();
      expect(existsSync(join(dataDirectory, 'runtime-settings.json'))).toBe(
        false,
      );
    },
  );

  it('fails explicitly without echoing malformed persisted credentials', () => {
    writeFileSync(
      join(dataDirectory, 'runtime-settings.json'),
      '{"tmdbAccessToken":"synthetic-private-value",',
    );
    expect(() => loadRuntimeSettings(environment)).toThrow(
      'file delle impostazioni server non è valido',
    );
    try {
      loadRuntimeSettings(environment);
    } catch (error) {
      expect(String(error)).not.toContain('synthetic-private-value');
    }
  });

  it('exposes settings through the API and rejects invalid or unapproved updates without echoing tokens', async () => {
    const server = createServer({ settings });
    try {
      const get = await server.inject({ method: 'GET', url: '/api/settings' });
      expect(get.statusCode).toBe(200);
      expect(get.headers['cache-control']).toBe('no-store');
      expect(get.body).not.toContain('synthetic-original-token');
      for (const body of [
        { pollIntervalSeconds: 0, approved: true },
        { pollIntervalSeconds: 1.5, approved: true },
        { pollIntervalSeconds: 2147484, approved: true },
        { pollIntervalSeconds: 5, approved: false },
        { pollIntervalSeconds: 5, approved: true, tmdbAccessToken: '' },
        {
          pollIntervalSeconds: 5,
          approved: true,
          tmdbAccessToken: 'synthetic secret',
        },
        { pollIntervalSeconds: 5, approved: true, listenHost: '0.0.0.0' },
      ]) {
        const response = await server.inject({
          method: 'PUT',
          url: '/api/settings',
          payload: { libraryRoot, stabilitySeconds: 15, ...body },
        });
        expect(response.statusCode).toBe(400);
        expect(response.body).not.toContain('synthetic secret');
      }
      const put = await server.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: {
          libraryRoot,
          pollIntervalSeconds: 8,
          stabilitySeconds: 16,
          approved: true,
          tmdbAccessToken: 'synthetic-new-token',
        },
      });
      expect(put.statusCode).toBe(200);
      expect(put.json().restartRequired).toBe(true);
      expect(put.body).not.toContain('synthetic-new-token');
      const malformed = await server.inject({
        method: 'PUT',
        url: '/api/settings',
        headers: { 'Content-Type': 'application/json' },
        payload: '{"tmdbAccessToken":"synthetic-private-value", invalid}',
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.body).not.toContain('synthetic-private-value');
      recordHistory();
      const blocked = await server.inject({
        method: 'PUT',
        url: '/api/settings',
        payload: {
          libraryRoot: otherLibrary,
          pollIntervalSeconds: 8,
          stabilitySeconds: 16,
          approved: true,
        },
      });
      expect(blocked.statusCode).toBe(409);
    } finally {
      await server.close();
    }
  });

  it('reports unconfigured settings explicitly', async () => {
    const server = createServer();
    try {
      for (const method of ['GET', 'PUT'] as const) {
        const response = await server.inject({ method, url: '/api/settings' });
        expect(response.statusCode).toBe(503);
      }
    } finally {
      await server.close();
    }
  });
});
