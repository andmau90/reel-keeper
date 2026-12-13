/**
 * Persisted, restart-only server settings. Saved values live in
 * runtime-settings.json (mode 0600) in the data directory and override the
 * environment at the next start; the running process keeps its active values.
 * Also binds each SQLite database to one library root.
 */
import {
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  ApiSettingsUpdateRequestSchema,
  type ApiSettingsResponse,
  type ApiSettingsUpdateRequest,
} from '@reelkeeper/shared';
import { loadServerConfig } from './config.js';
import type { SqliteDatabase } from './db/connection.js';

/** Persisted overrides: the update request without the approval flag. */
type SettingsOverrides = Omit<ApiSettingsUpdateRequest, 'approved'>;

/** Identifies a settings failure safe to display without disclosing secrets. */
export class SettingsError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
  }
}

/** True for ENOENT errors. */
const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/**
 * Reads runtime-settings.json. A missing file means no overrides; a symlink,
 * non-file, oversized or schema-invalid file is rejected, never silently ignored.
 * Error messages deliberately omit file contents (they may hold the TMDB token).
 */
const readOverrides = (
  dataDirectory: string,
): SettingsOverrides | undefined => {
  const filename = join(dataDirectory, 'runtime-settings.json');
  let contents: string;
  try {
    const info = lstatSync(filename);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 32_768) {
      throw new SettingsError(
        'Il file delle impostazioni server non è valido.',
      );
    }
    contents = readFileSync(filename, 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw new SettingsError('Impossibile leggere le impostazioni server.');
  }
  try {
    const parsed: unknown = JSON.parse(contents);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid settings object');
    }
    const parsedSettings = ApiSettingsUpdateRequestSchema.parse({
      ...parsed,
      approved: true,
    });
    return {
      libraryRoot: parsedSettings.libraryRoot,
      ...(parsedSettings.tvLibraryRoot !== undefined
        ? { tvLibraryRoot: parsedSettings.tvLibraryRoot }
        : {}),
      pollIntervalSeconds: parsedSettings.pollIntervalSeconds,
      stabilitySeconds: parsedSettings.stabilitySeconds,
      automaticWrites: parsedSettings.automaticWrites ?? true,
      paused: parsedSettings.paused ?? false,
      exclusions: parsedSettings.exclusions ?? [],
      ...(parsedSettings.tmdbAccessToken !== undefined
        ? { tmdbAccessToken: parsedSettings.tmdbAccessToken }
        : {}),
    };
  } catch {
    throw new SettingsError('Il file delle impostazioni server non è valido.');
  }
};

/**
 * Loads persisted overrides before constructing any filesystem dependencies.
 * The environment is validated first (it locates the data directory), then
 * again with overrides applied, so saved values go through the same checks.
 */
export const loadRuntimeSettings = (
  environment: NodeJS.ProcessEnv = process.env,
) => {
  const baseConfig = loadServerConfig(environment);
  const overrides = readOverrides(baseConfig.dataDirectory);
  const config = loadServerConfig({
    ...environment,
    MOVIE_LIBRARY_ROOT:
      overrides?.libraryRoot ?? environment.MOVIE_LIBRARY_ROOT,
    TV_LIBRARY_ROOT: overrides?.tvLibraryRoot ?? environment.TV_LIBRARY_ROOT,
    WATCHER_POLL_INTERVAL_SECONDS:
      overrides?.pollIntervalSeconds.toString() ??
      environment.WATCHER_POLL_INTERVAL_SECONDS,
    WATCHER_STABILITY_SECONDS:
      overrides?.stabilitySeconds.toString() ??
      environment.WATCHER_STABILITY_SECONDS,
  });
  const accessToken =
    overrides?.tmdbAccessToken ?? environment.TMDB_ACCESS_TOKEN?.trim();
  return {
    config,
    accessToken,
    overrides,
    baseLibraryRoot: baseConfig.libraryRoot,
    stabilitySeconds:
      overrides?.stabilitySeconds ??
      Number(environment.WATCHER_STABILITY_SECONDS?.trim() || 15),
    automaticWrites: overrides?.automaticWrites ?? true,
    paused: overrides?.paused ?? false,
    exclusions: overrides?.exclusions ?? [],
  };
};

type RuntimeSettings = ReturnType<typeof loadRuntimeSettings>;

/** Compares two directories by real path; a missing path is compared lexically. */
const sameDirectory = (left: string, right: string): boolean => {
  const canonical = (path: string) => {
    try {
      return realpathSync(path);
    } catch (error) {
      if (isMissing(error)) return resolve(path);
      throw error;
    }
  };
  return relative(canonical(left), canonical(right)) === '';
};

/** Like sameDirectory, where an empty string means the TV root is unset. */
const sameOptionalDirectory = (left: string, right: string): boolean =>
  left === '' || right === '' ? left === right : sameDirectory(left, right);

/** True when child equals parent or lies below it. */
const containsPath = (parent: string, child: string): boolean => {
  const path = relative(parent, child);
  return (
    path === '' ||
    (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
  );
};

/** Probe over every table that holds library-relative paths; any row means non-empty. */
const LIBRARY_TABLES = `SELECT 1 FROM inbox_items
  UNION ALL SELECT 1 FROM operation_batches
  UNION ALL SELECT 1 FROM operations
  UNION ALL SELECT 1 FROM movie_metadata_state
  UNION ALL SELECT 1 FROM movies
  LIMIT 1`;

/** An empty database holds no paths that a different library root could invalidate. */
const isDatabaseEmpty = (database: SqliteDatabase): boolean =>
  !database.prepare(LIBRARY_TABLES).get();

/**
 * Verifies that a database belongs to the root and records the binding.
 * Stored paths are library-relative, so pointing a non-empty database at a
 * different root would corrupt history and undo: that is refused with 409.
 */
const bindLibraryRoot = (
  database: SqliteDatabase,
  root: string,
  fallbackPrevious: string,
  label: string,
): void => {
  const bound = database
    .prepare<[], { value: string }>(
      "SELECT value FROM settings WHERE key = 'library.root'",
    )
    .get();
  const previousRoot: string = bound
    ? JSON.parse(bound.value)
    : fallbackPrevious;
  if (!sameDirectory(previousRoot, root) && !isDatabaseEmpty(database)) {
    throw new SettingsError(
      `${label} salvata non corrisponde al database. Ripristina il percorso precedente o usa una cartella dati separata.`,
      409,
    );
  }
  database
    .prepare(
      "INSERT INTO settings (key, value) VALUES ('library.root', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(JSON.stringify(realpathSync(root)));
};

/** Persists restart-only settings and binds relative-path records to one library. */
export class ServerSettings {
  private saved: SettingsOverrides;

  constructor(
    private readonly database: SqliteDatabase,
    private readonly runtime: RuntimeSettings,
    private readonly tvDatabase?: SqliteDatabase,
  ) {
    const { config, overrides } = runtime;
    this.saved = overrides ?? {
      libraryRoot: config.libraryRoot,
      tvLibraryRoot: config.tvLibraryRoot ?? '',
      pollIntervalSeconds: config.watcherPollIntervalMs / 1000,
      stabilitySeconds: runtime.stabilitySeconds,
      automaticWrites: runtime.automaticWrites,
      paused: runtime.paused,
      exclusions: runtime.exclusions,
    };
    bindLibraryRoot(
      database,
      config.libraryRoot,
      runtime.baseLibraryRoot,
      'La libreria',
    );
    if (tvDatabase && config.tvLibraryRoot) {
      bindLibraryRoot(
        tvDatabase,
        config.tvLibraryRoot,
        config.tvLibraryRoot,
        'La libreria serie TV',
      );
    }
  }
  // Changing a library root is only allowed while its database is still empty.
  private isLibraryEmpty = (): boolean => isDatabaseEmpty(this.database);

  private isTvLibraryEmpty = (): boolean =>
    !this.tvDatabase || isDatabaseEmpty(this.tvDatabase);

  /** Returns active (running) versus saved values; the token is reduced to a boolean. */
  get = (): ApiSettingsResponse => {
    const { config, accessToken, stabilitySeconds } = this.runtime;
    const active = {
      libraryRoot: config.libraryRoot,
      tvLibraryRoot: config.tvLibraryRoot ?? '',
      pollIntervalSeconds: config.watcherPollIntervalMs / 1000,
      stabilitySeconds,
      tmdbTokenConfigured: Boolean(accessToken),
      automaticWrites: this.runtime.automaticWrites,
      paused: this.runtime.paused,
      exclusions: this.runtime.exclusions,
    };
    const saved = {
      libraryRoot: this.saved.libraryRoot,
      tvLibraryRoot: this.saved.tvLibraryRoot ?? active.tvLibraryRoot,
      pollIntervalSeconds: this.saved.pollIntervalSeconds,
      stabilitySeconds: this.saved.stabilitySeconds,
      tmdbTokenConfigured: Boolean(this.saved.tmdbAccessToken ?? accessToken),
      automaticWrites: this.saved.automaticWrites ?? true,
      paused: this.saved.paused ?? false,
      exclusions: this.saved.exclusions ?? [],
    };
    const tokenChangePending =
      this.saved.tmdbAccessToken !== undefined &&
      this.saved.tmdbAccessToken !== accessToken;
    return {
      restartAvailable: false,
      active,
      saved,
      tokenChangePending,
      restartRequired:
        tokenChangePending ||
        !sameDirectory(saved.libraryRoot, active.libraryRoot) ||
        !sameOptionalDirectory(saved.tvLibraryRoot, active.tvLibraryRoot) ||
        saved.pollIntervalSeconds !== active.pollIntervalSeconds ||
        saved.stabilitySeconds !== active.stabilitySeconds ||
        saved.automaticWrites !== active.automaticWrites ||
        saved.paused !== active.paused ||
        JSON.stringify(saved.exclusions) !== JSON.stringify(active.exclusions),
      canChangeLibrary: this.isLibraryEmpty(),
      canChangeTvLibrary: this.isTvLibraryEmpty(),
      dataDirectory: config.dataDirectory,
      listenHost: config.listenHost,
      listenPort: config.listenPort,
    };
  };

  /**
   * Validates and saves new settings; they apply after a restart. Roots must be
   * absolute, existing, non-symlink directories, separate from each other and from
   * the data directory (movie and TV roots may be identical). The file is written
   * to a temp name then renamed, so a failure never leaves a half-written file.
   */
  update = (request: ApiSettingsUpdateRequest): ApiSettingsResponse => {
    const { config } = this.runtime;
    let libraryRoot: string;
    try {
      if (!isAbsolute(request.libraryRoot)) {
        throw new SettingsError(
          'Il percorso della libreria deve essere assoluto.',
        );
      }
      if (!lstatSync(request.libraryRoot).isDirectory()) {
        throw new SettingsError(
          'La libreria deve essere una cartella esistente, non un collegamento simbolico.',
        );
      }
      libraryRoot = realpathSync(request.libraryRoot);
      const dataDirectory = realpathSync(config.dataDirectory);
      if (
        containsPath(libraryRoot, dataDirectory) ||
        containsPath(dataDirectory, libraryRoot)
      ) {
        throw new SettingsError(
          'La libreria e la cartella dati devono essere separate.',
        );
      }
    } catch (error) {
      if (error instanceof SettingsError) throw error;
      throw new SettingsError(
        'La cartella della libreria non esiste o non è accessibile.',
      );
    }
    if (
      !sameDirectory(libraryRoot, config.libraryRoot) &&
      !this.isLibraryEmpty()
    ) {
      throw new SettingsError(
        'La libreria contiene elementi o cronologia: usa una cartella dati separata per cambiare libreria.',
        409,
      );
    }
    let tvLibraryRoot = '';
    const requestedTvRoot =
      request.tvLibraryRoot ?? this.saved.tvLibraryRoot ?? '';
    if (requestedTvRoot) {
      try {
        if (!isAbsolute(requestedTvRoot)) {
          throw new SettingsError(
            'Il percorso della libreria serie TV deve essere assoluto.',
          );
        }
        if (!lstatSync(requestedTvRoot).isDirectory()) {
          throw new SettingsError(
            'La libreria serie TV deve essere una cartella esistente, non un collegamento simbolico.',
          );
        }
        const canonicalTv = realpathSync(requestedTvRoot);
        if (!sameDirectory(canonicalTv, libraryRoot)) {
          const dataDirectory = realpathSync(config.dataDirectory);
          if (
            containsPath(canonicalTv, libraryRoot) ||
            containsPath(libraryRoot, canonicalTv)
          ) {
            throw new SettingsError(
              'Le librerie film e serie TV devono essere cartelle separate o la stessa cartella.',
            );
          }
          if (
            containsPath(canonicalTv, dataDirectory) ||
            containsPath(dataDirectory, canonicalTv)
          ) {
            throw new SettingsError(
              'La libreria serie TV e la cartella dati devono essere separate.',
            );
          }
          tvLibraryRoot = canonicalTv;
        }
      } catch (error) {
        if (error instanceof SettingsError) throw error;
        throw new SettingsError(
          'La cartella della libreria serie TV non esiste o non è accessibile.',
        );
      }
    }
    if (
      !sameOptionalDirectory(tvLibraryRoot, config.tvLibraryRoot ?? '') &&
      !this.isTvLibraryEmpty()
    ) {
      throw new SettingsError(
        'La libreria serie TV contiene elementi o cronologia: usa una cartella dati separata per cambiare libreria.',
        409,
      );
    }
    const next: SettingsOverrides = {
      libraryRoot,
      tvLibraryRoot,
      pollIntervalSeconds: request.pollIntervalSeconds,
      stabilitySeconds: request.stabilitySeconds,
      automaticWrites:
        request.automaticWrites ?? this.saved.automaticWrites ?? true,
      paused: request.paused ?? this.saved.paused ?? false,
      exclusions: request.exclusions ?? this.saved.exclusions ?? [],
      ...(this.saved.tmdbAccessToken !== undefined
        ? { tmdbAccessToken: this.saved.tmdbAccessToken }
        : {}),
      ...(request.tmdbAccessToken !== undefined
        ? { tmdbAccessToken: request.tmdbAccessToken }
        : {}),
    };
    const filename = join(config.dataDirectory, 'runtime-settings.json');
    const temporary = join(
      config.dataDirectory,
      `.runtime-settings-${randomUUID()}.tmp`,
    );
    try {
      writeFileSync(temporary, JSON.stringify(next), {
        mode: 0o600,
        flag: 'wx',
      });
      renameSync(temporary, filename);
    } catch {
      try {
        unlinkSync(temporary);
      } catch (error) {
        if (!isMissing(error)) {
          throw new SettingsError(
            'Salvataggio non riuscito; impossibile rimuovere il file temporaneo delle impostazioni.',
            500,
          );
        }
      }
      throw new SettingsError(
        'Impossibile salvare le impostazioni server.',
        500,
      );
    }
    this.saved = next;
    return this.get();
  };
}
