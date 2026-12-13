/**
 * Environment-driven server configuration. Validates paths, ports and the
 * remote-access policy up front so the process fails fast on unsafe setups.
 */
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { systemDirectoryNames } from './filesystem/library-scanner.js';

/**
 * Contains the required runtime paths for the server.
 */
export interface ServerConfig {
  /** NAS-local directory for SQLite, logs, and application data. */
  dataDirectory: string;
  /** Root directory containing loose files and movie folders. */
  libraryRoot: string;
  /** Separate root for TV series; undefined when series share libraryRoot. */
  tvLibraryRoot: string | undefined;
  /** Network interface used by the server listener. */
  listenHost: string;
  /** TCP port used by the server listener. */
  listenPort: number;
  /** Interval between library scans, in milliseconds. */
  watcherPollIntervalMs: number;
  /** Number of unchanged poll intervals required before processing. */
  watcherStablePolls: number;
  /** Enables the explicitly approved removal of a whole movie. */
  movieDeletionEnabled: boolean;
  /** Password required by HTTP Basic authentication, when configured. */
  accessPassword: string | undefined;
}

// Non-loopback listening requires REELKEEPER_ALLOW_REMOTE=true and a password.
const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;

/** True when child equals parent or lies below it (path-segment aware). */
const containsPath = (parent: string, child: string): boolean => {
  const path = relative(parent, child);
  return (
    path === '' ||
    (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
  );
};

/**
 * Reads required paths and prevents application data from entering the library.
 *
 * @param environment Process environment or a test environment.
 * @returns Normalized server paths.
 * @throws If either path is missing or the data directory is within the library.
 */
export function loadServerConfig(
  environment: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  systemDirectoryNames(environment);
  const dataDirectory = environment.REELKEEPER_DATA_DIR?.trim();
  const libraryRoot = environment.MOVIE_LIBRARY_ROOT?.trim();

  if (!dataDirectory) {
    throw new Error('REELKEEPER_DATA_DIR must be configured.');
  }
  if (!libraryRoot) {
    throw new Error('MOVIE_LIBRARY_ROOT must be configured.');
  }

  const resolvedDataDirectory = resolve(dataDirectory);
  const resolvedLibraryRoot = resolve(libraryRoot);
  const relativeDataPath = relative(resolvedLibraryRoot, resolvedDataDirectory);
  if (
    relativeDataPath === '' ||
    (!relativeDataPath.startsWith(`..${sep}`) &&
      relativeDataPath !== '..' &&
      !isAbsolute(relativeDataPath))
  ) {
    throw new Error('REELKEEPER_DATA_DIR must be outside MOVIE_LIBRARY_ROOT.');
  }

  // A TV root equal to the movie root means series share it; otherwise the two
  // roots and the data directory must not nest.
  const tvLibraryInput = environment.TV_LIBRARY_ROOT?.trim();
  let tvLibraryRoot: string | undefined;
  if (tvLibraryInput) {
    const resolvedTvRoot = resolve(tvLibraryInput);
    if (relative(resolvedLibraryRoot, resolvedTvRoot) !== '') {
      if (
        containsPath(resolvedLibraryRoot, resolvedTvRoot) ||
        containsPath(resolvedTvRoot, resolvedLibraryRoot)
      ) {
        throw new Error(
          'TV_LIBRARY_ROOT and MOVIE_LIBRARY_ROOT must be separate directories.',
        );
      }
      if (
        containsPath(resolvedTvRoot, resolvedDataDirectory) ||
        containsPath(resolvedDataDirectory, resolvedTvRoot)
      ) {
        throw new Error('REELKEEPER_DATA_DIR must be outside TV_LIBRARY_ROOT.');
      }
      tvLibraryRoot = resolvedTvRoot;
    }
  }

  const pollIntervalSeconds = readPositiveInteger(
    environment.WATCHER_POLL_INTERVAL_SECONDS,
    5,
    'WATCHER_POLL_INTERVAL_SECONDS',
  );
  const stabilitySeconds = readPositiveInteger(
    environment.WATCHER_STABILITY_SECONDS,
    15,
    'WATCHER_STABILITY_SECONDS',
  );
  const listenHost = environment.REELKEEPER_HOST?.trim() || '127.0.0.1';
  if (/[\\/\s]/.test(listenHost)) {
    throw new Error('REELKEEPER_HOST must be a hostname or IP address.');
  }
  const accessPassword =
    environment.REELKEEPER_ACCESS_PASSWORD?.trim() || undefined;
  if (accessPassword !== undefined && accessPassword.length < 8) {
    throw new Error(
      'REELKEEPER_ACCESS_PASSWORD must have 8 or more characters.',
    );
  }
  if (!LOOPBACK_HOST.test(listenHost)) {
    if (environment.REELKEEPER_ALLOW_REMOTE?.trim() !== 'true') {
      throw new Error(
        'REELKEEPER_HOST must be a loopback address unless REELKEEPER_ALLOW_REMOTE=true.',
      );
    }
    if (accessPassword === undefined) {
      throw new Error(
        'REELKEEPER_ACCESS_PASSWORD is required when the server is reachable remotely.',
      );
    }
  }
  const listenPort = readPositiveInteger(
    environment.REELKEEPER_PORT,
    3000,
    'REELKEEPER_PORT',
  );
  if (listenPort > 65_535) {
    throw new Error('REELKEEPER_PORT must be between 1 and 65535.');
  }
  // setTimeout cannot represent delays above 2^31-1 ms.
  const watcherPollIntervalMs = pollIntervalSeconds * 1000;
  if (watcherPollIntervalMs > 2_147_483_647) {
    throw new Error('WATCHER_POLL_INTERVAL_SECONDS is too large.');
  }

  const movieDeletion = environment.REELKEEPER_ENABLE_MOVIE_DELETION?.trim();
  if (
    movieDeletion !== undefined &&
    movieDeletion !== '' &&
    movieDeletion !== 'true' &&
    movieDeletion !== 'false'
  ) {
    throw new Error('REELKEEPER_ENABLE_MOVIE_DELETION must be true or false.');
  }

  return {
    dataDirectory: resolvedDataDirectory,
    libraryRoot: resolvedLibraryRoot,
    tvLibraryRoot,
    listenHost,
    listenPort,
    watcherPollIntervalMs,
    watcherStablePolls: Math.ceil(stabilitySeconds / pollIntervalSeconds),
    movieDeletionEnabled: movieDeletion === 'true',
    accessPassword,
  };
}

/** Parses an optional env value as a positive safe integer, else uses the fallback. */
function readPositiveInteger(
  value: string | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive whole number.`);
  }
  return parsed;
}
