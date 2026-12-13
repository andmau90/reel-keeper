/**
 * Package administration API served by the launcher under /package-admin:
 * status, saving settings (library roots, TMDB token, autostart), backend
 * restart and a redacted log tail. Settings live in the private
 * package-settings.json (mode 0600) in the package var directory.
 *
 * Security model: the launcher has already applied Basic auth. State-changing
 * POSTs also need a same-host Origin (CSRF defense), a JSON content type, a
 * body of at most 16 KiB and an explicit approved flag, and run one at a time.
 * Library roots must be real, symlink-free directories separate from the data
 * directory; the TMDB token is never returned and is scrubbed from log output.
 */
import { randomUUID } from 'node:crypto';
import {
  lstat,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';

// Private package var directory provided by start-stop-status; admin is disabled (503) without it.
const variableDirectory = process.env.REELKEEPER_SPK_VAR;
const configPath =
  variableDirectory && resolve(variableDirectory, 'package-settings.json');
const autostartPath =
  variableDirectory && resolve(variableDirectory, 'autostart');
const logPath =
  variableDirectory && resolve(variableDirectory, 'logs', 'reelkeeper.log');

/** Reads version.json written at build time; null when absent (e.g. development). */
async function loadVersions() {
  try {
    return JSON.parse(
      await readFile(new URL('./version.json', import.meta.url), 'utf8'),
    );
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** lstat-based existence check that does not follow symlinks. */
async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Loads the private settings file. Used by the launcher at start and by the admin API.
 * Returns {} when missing; a symlink, oversized or malformed file throws.
 */
export async function loadPackageSettings() {
  if (!configPath || !(await exists(configPath))) return {};
  const info = await lstat(configPath);
  if (info.isSymbolicLink() || !info.isFile() || info.size > 16384) {
    throw new Error('Invalid private package settings.');
  }
  const settings = JSON.parse(await readFile(configPath, 'utf8'));
  if (
    !settings ||
    typeof settings !== 'object' ||
    typeof settings.libraryRoot !== 'string' ||
    typeof settings.token !== 'string' ||
    (settings.tvLibraryRoot !== undefined &&
      typeof settings.tvLibraryRoot !== 'string')
  ) {
    throw new Error('Invalid private package settings.');
  }
  return settings;
}

/** Sends a JSON response that must never be cached. */
function respond(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

/** Reads a JSON body, aborting beyond 16 KiB. */
async function requestJson(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 16384) throw new Error('Richiesta troppo grande.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Validates and persists settings. The library must be an absolute real directory,
 * separate from the data directory (and the TV root); changing a root once a database
 * exists is refused, because stored paths are library-relative. An empty token keeps
 * the previous one. The file is written atomically via a temp file.
 */
async function saveSettings(body) {
  if (
    !body ||
    typeof body !== 'object' ||
    typeof body.libraryRoot !== 'string' ||
    typeof body.token !== 'string' ||
    typeof body.autostart !== 'boolean'
  )
    throw new Error('Impostazioni non valide.');
  const libraryRoot = body.libraryRoot.trim();
  if (
    !isAbsolute(libraryRoot) ||
    body.token.length > 4096 ||
    /[\r\n\0]/.test(body.token)
  )
    throw new Error('Percorso o token non validi.');
  const canonical = await realpath(libraryRoot);
  if (
    !(await stat(canonical)).isDirectory() ||
    canonical !== resolve(libraryRoot)
  ) {
    throw new Error(
      'La videoteca deve essere una directory esistente senza link simbolici.',
    );
  }
  const data = await realpath(process.env.REELKEEPER_DATA_DIR);
  const within = (a, b) => {
    const r = relative(a, b);
    return !r || (!r.startsWith(`..${sep}`) && r !== '..' && !isAbsolute(r));
  };
  if (within(canonical, data) || within(data, canonical)) {
    throw new Error('La videoteca e i dati devono essere separati.');
  }
  const previous = await loadPackageSettings();
  const previousRoot =
    previous.libraryRoot || process.env.MOVIE_LIBRARY_ROOT || '';
  if (
    previousRoot &&
    resolve(previousRoot) !== canonical &&
    (await exists(resolve(data, 'reelkeeper.sqlite')))
  ) {
    throw new Error(
      'Non è possibile cambiare videoteca con un database esistente.',
    );
  }
  const tvInput =
    body.tvLibraryRoot === undefined
      ? (previous.tvLibraryRoot ?? process.env.TV_LIBRARY_ROOT ?? '')
      : body.tvLibraryRoot;
  if (typeof tvInput !== 'string') throw new Error('Impostazioni non valide.');
  let tvLibraryRoot = tvInput.trim();
  if (tvLibraryRoot) {
    if (!isAbsolute(tvLibraryRoot)) {
      throw new Error('Percorso della libreria serie TV non valido.');
    }
    const tvCanonical = await realpath(tvLibraryRoot);
    if (
      !(await stat(tvCanonical)).isDirectory() ||
      tvCanonical !== resolve(tvLibraryRoot)
    ) {
      throw new Error(
        'La libreria serie TV deve essere una directory esistente senza link simbolici.',
      );
    }
    if (tvCanonical === canonical) {
      tvLibraryRoot = '';
    } else if (
      within(tvCanonical, canonical) ||
      within(canonical, tvCanonical) ||
      within(tvCanonical, data) ||
      within(data, tvCanonical)
    ) {
      throw new Error(
        'Le librerie film, serie TV e i dati devono essere separati.',
      );
    }
  }
  const previousTvRoot =
    previous.tvLibraryRoot ?? process.env.TV_LIBRARY_ROOT ?? '';
  if (
    previousTvRoot &&
    resolve(previousTvRoot) !== resolve(tvLibraryRoot) &&
    (await exists(resolve(data, 'tv', 'reelkeeper.sqlite')))
  ) {
    throw new Error(
      'Non è possibile cambiare la libreria serie TV con un database esistente.',
    );
  }
  const token =
    body.token || previous.token || process.env.TMDB_ACCESS_TOKEN || '';
  if (!token) throw new Error('Inserire il token TMDB.');
  const temp = `${configPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temp,
      JSON.stringify({ libraryRoot, tvLibraryRoot, token }),
      {
        flag: 'wx',
        mode: 0o600,
      },
    );
    await rename(temp, configPath);
  } finally {
    await rm(temp, { force: true });
  }
  await writeFile(autostartPath, body.autostart ? 'true\n' : 'false\n', {
    mode: 0o600,
  });
}

/**
 * Builds the /package-admin request handler.
 * Routes: GET /package-admin (page), GET /package-admin/api (status), POST
 * /package-admin/api (save and restart), POST /package-admin/api/restart,
 * GET /package-admin/api/log. Failures are logged in detail but answered with a
 * generic message.
 */
export function createAdminHandler({ getStatus, restartBackend }) {
  let updating = false;
  return async (req, res) => {
    if (!configPath)
      return respond(res, 503, {
        error: 'Configurazione DSM non disponibile.',
      });
    try {
      if (req.url === '/package-admin/api' && req.method === 'GET') {
        const settings = await loadPackageSettings();
        return respond(res, 200, {
          libraryRoot:
            settings.libraryRoot || process.env.MOVIE_LIBRARY_ROOT || '',
          tvLibraryRoot:
            settings.tvLibraryRoot ?? process.env.TV_LIBRARY_ROOT ?? '',
          tokenConfigured: Boolean(
            settings.token || process.env.TMDB_ACCESS_TOKEN,
          ),
          autostart: (await exists(autostartPath))
            ? (await readFile(autostartPath, 'utf8')).trim() === 'true'
            : process.env.REELKEEPER_AUTOSTART !== 'false',
          status: getStatus(),
          versions: await loadVersions(),
        });
      }
      if (req.url === '/package-admin/api/restart' && req.method === 'POST') {
        // CSRF guard: browsers always send Origin on cross-site POSTs.
        const origin = req.headers.origin;
        if (
          !origin ||
          new URL(origin).host !== req.headers.host ||
          !req.headers['content-type']?.startsWith('application/json')
        ) {
          return respond(res, 403, { error: 'Origine non consentita.' });
        }
        if (updating)
          return respond(res, 409, { error: 'Aggiornamento già in corso.' });
        updating = true;
        try {
          const body = await requestJson(req);
          if (body.approved !== true)
            return respond(res, 400, { error: 'Conferma richiesta.' });
          await restartBackend();
          if (getStatus() !== 'running') {
            return respond(res, 503, {
              error: 'Il servizio non è pronto. Controllare i log.',
            });
          }
          return respond(res, 200, { status: getStatus() });
        } finally {
          updating = false;
        }
      }
      if (req.url === '/package-admin/api/log' && req.method === 'GET') {
        // Only the last 64 KiB of a regular (non-symlink) log file is read.
        let text = '';
        if (await exists(logPath)) {
          const logInfo = await lstat(logPath);
          if (logInfo.isSymbolicLink() || !logInfo.isFile()) {
            throw new Error('Invalid log file.');
          }
          const file = await open(logPath, 'r');
          try {
            const info = await file.stat();
            if (!info.isFile()) throw new Error('Invalid log file.');
            const length = Math.min(info.size, 65536);
            const buffer = Buffer.alloc(length);
            const result = await file.read(
              buffer,
              0,
              length,
              info.size - length,
            );
            text = buffer.subarray(0, result.bytesRead).toString('utf8');
          } finally {
            await file.close();
          }
        }
        const settings = await loadPackageSettings();
        // Never leak the TMDB token through the log view.
        for (const token of [settings.token, process.env.TMDB_ACCESS_TOKEN]) {
          if (token) text = text.replaceAll(token, '[redacted]');
        }
        return respond(res, 200, { log: text });
      }
      if (req.url === '/package-admin/api' && req.method === 'POST') {
        const origin = req.headers.origin;
        if (
          !origin ||
          new URL(origin).host !== req.headers.host ||
          !req.headers['content-type']?.startsWith('application/json')
        ) {
          return respond(res, 403, { error: 'Origine non consentita.' });
        }
        if (updating)
          return respond(res, 409, { error: 'Aggiornamento già in corso.' });
        updating = true;
        try {
          const body = await requestJson(req);
          if (body.approved !== true)
            return respond(res, 400, { error: 'Conferma richiesta.' });
          await saveSettings(body);
          await restartBackend();
          if (getStatus() !== 'running') {
            return respond(res, 503, {
              error:
                'Impostazioni salvate, ma il servizio non è pronto. Controllare i log.',
            });
          }
          return respond(res, 200, { status: getStatus() });
        } finally {
          updating = false;
        }
      }
      if (
        (req.url === '/package-admin' || req.url === '/package-admin/') &&
        req.method === 'GET'
      ) {
        const html = await readFile(
          new URL('./package-admin.html', import.meta.url),
        );
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(html);
      }
      return respond(res, 404, { error: 'Risorsa non trovata.' });
    } catch (error) {
      console.error('Package administration error:', error);
      return respond(res, 400, {
        error: 'Operazione non riuscita. Controllare i log del pacchetto.',
      });
    }
  };
}
