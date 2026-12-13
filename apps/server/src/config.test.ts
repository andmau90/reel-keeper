import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadServerConfig } from './config.js';

describe('loadServerConfig', () => {
  it('requires both the data directory and movie-library root', () => {
    expect(() => loadServerConfig({})).toThrow('REELKEEPER_DATA_DIR');
    expect(() =>
      loadServerConfig({ REELKEEPER_DATA_DIR: '/volume1/appdata/reelkeeper' }),
    ).toThrow('MOVIE_LIBRARY_ROOT');
  });

  it('normalizes paths and rejects application data inside the movie library', () => {
    const libraryRoot = join(tmpdir(), 'reelkeeper-movies');
    const dataDirectory = join(tmpdir(), 'reelkeeper-appdata');
    expect(
      loadServerConfig({
        REELKEEPER_DATA_DIR: dataDirectory,
        MOVIE_LIBRARY_ROOT: libraryRoot,
      }),
    ).toEqual({
      dataDirectory: resolve(dataDirectory),
      libraryRoot: resolve(libraryRoot),
      listenHost: '127.0.0.1',
      listenPort: 3000,
      watcherPollIntervalMs: 5000,
      watcherStablePolls: 3,
      movieDeletionEnabled: false,
      accessPassword: undefined,
    });

    expect(() =>
      loadServerConfig({
        REELKEEPER_DATA_DIR: join(libraryRoot, 'appdata'),
        MOVIE_LIBRARY_ROOT: libraryRoot,
      }),
    ).toThrow('must be outside');
  });

  it('accepts a separate TV root and treats an equal one as shared', () => {
    const libraryRoot = join(tmpdir(), 'reelkeeper-movies');
    const tvRoot = join(tmpdir(), 'reelkeeper-series');
    const environment = {
      REELKEEPER_DATA_DIR: join(tmpdir(), 'reelkeeper-appdata'),
      MOVIE_LIBRARY_ROOT: libraryRoot,
    };
    expect(
      loadServerConfig({ ...environment, TV_LIBRARY_ROOT: tvRoot })
        .tvLibraryRoot,
    ).toBe(resolve(tvRoot));
    expect(
      loadServerConfig({ ...environment, TV_LIBRARY_ROOT: libraryRoot })
        .tvLibraryRoot,
    ).toBeUndefined();
    expect(loadServerConfig(environment).tvLibraryRoot).toBeUndefined();
    expect(() =>
      loadServerConfig({
        ...environment,
        TV_LIBRARY_ROOT: join(libraryRoot, 'series'),
      }),
    ).toThrow('separate directories');
    expect(() =>
      loadServerConfig({
        ...environment,
        TV_LIBRARY_ROOT: join(tmpdir(), 'reelkeeper-appdata', 'tv'),
      }),
    ).toThrow('outside TV_LIBRARY_ROOT');
  });

  it('enables whole-movie deletion only with an explicit true value', () => {
    const environment = {
      REELKEEPER_DATA_DIR: join(tmpdir(), 'reelkeeper-appdata'),
      MOVIE_LIBRARY_ROOT: join(tmpdir(), 'reelkeeper-movies'),
    };
    expect(
      loadServerConfig({
        ...environment,
        REELKEEPER_ENABLE_MOVIE_DELETION: 'true',
      }).movieDeletionEnabled,
    ).toBe(true);
    expect(
      loadServerConfig({
        ...environment,
        REELKEEPER_ENABLE_MOVIE_DELETION: 'false',
      }).movieDeletionEnabled,
    ).toBe(false);
    expect(() =>
      loadServerConfig({
        ...environment,
        REELKEEPER_ENABLE_MOVIE_DELETION: 'yes',
      }),
    ).toThrow('REELKEEPER_ENABLE_MOVIE_DELETION');
  });

  it('configures watcher timing and rejects invalid intervals', () => {
    const config = loadServerConfig({
      REELKEEPER_DATA_DIR: join(tmpdir(), 'reelkeeper-appdata'),
      MOVIE_LIBRARY_ROOT: join(tmpdir(), 'reelkeeper-movies'),
      WATCHER_POLL_INTERVAL_SECONDS: '4',
      WATCHER_STABILITY_SECONDS: '10',
      REELKEEPER_HOST: 'localhost',
      REELKEEPER_PORT: '8080',
    });

    expect(config.watcherPollIntervalMs).toBe(4000);
    expect(config.watcherStablePolls).toBe(3);
    expect(config.listenHost).toBe('localhost');
    expect(config.listenPort).toBe(8080);
    expect(() =>
      loadServerConfig({
        REELKEEPER_DATA_DIR: join(tmpdir(), 'reelkeeper-appdata'),
        MOVIE_LIBRARY_ROOT: join(tmpdir(), 'reelkeeper-movies'),
        WATCHER_POLL_INTERVAL_SECONDS: '0',
      }),
    ).toThrow('WATCHER_POLL_INTERVAL_SECONDS');
  });

  it('refuses a non-loopback host without explicit remote access and a password', () => {
    const environment = {
      REELKEEPER_DATA_DIR: join(tmpdir(), 'reelkeeper-appdata'),
      MOVIE_LIBRARY_ROOT: join(tmpdir(), 'reelkeeper-movies'),
      REELKEEPER_HOST: '0.0.0.0',
    };
    expect(() => loadServerConfig(environment)).toThrow(
      'REELKEEPER_ALLOW_REMOTE',
    );
    expect(() =>
      loadServerConfig({ ...environment, REELKEEPER_ALLOW_REMOTE: 'true' }),
    ).toThrow('REELKEEPER_ACCESS_PASSWORD');
    expect(
      loadServerConfig({
        ...environment,
        REELKEEPER_ALLOW_REMOTE: 'true',
        REELKEEPER_ACCESS_PASSWORD: 'long-enough-secret',
      }),
    ).toMatchObject({
      listenHost: '0.0.0.0',
      accessPassword: 'long-enough-secret',
    });
    expect(() =>
      loadServerConfig({
        ...environment,
        REELKEEPER_HOST: '127.0.0.1',
        REELKEEPER_ACCESS_PASSWORD: 'short',
      }),
    ).toThrow('8 or more');
  });
});
