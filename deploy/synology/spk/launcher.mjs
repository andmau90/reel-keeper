/**
 * Entry point of the DSM package. Runs the web server (default port 3001) that
 * serves the built web app, proxies /api/* to the backend on 127.0.0.1:3000 and
 * hosts the /package-admin handler. It also supervises the backend
 * (supervisor.js), tracking its state for the admin page.
 *
 * Security model: the backend listens on loopback only, so this server is the
 * single network entry point. When REELKEEPER_ACCESS_PASSWORD is set, every
 * request, admin included, needs HTTP Basic auth (constant-time comparison);
 * without it the server logs a warning. Static files reject dot segments and
 * symlinks that resolve outside the web root.
 */
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import console from 'node:console';
import { setTimeout, clearTimeout, setInterval } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer, request as httpRequest } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdminHandler, loadPackageSettings } from './package-admin.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const webRoot = await realpath(resolve(root, 'web'));
const backendPort = Number(process.env.REELKEEPER_PORT ?? 3000);
const webPort = Number(process.env.REELKEEPER_SPK_WEB_PORT ?? 3001);
if (
  ![backendPort, webPort].every(
    (port) => Number.isInteger(port) && port > 0 && port <= 65535,
  ) ||
  backendPort === webPort
) {
  throw new Error('Invalid or conflicting backend and web ports.');
}
const accessPassword = process.env.REELKEEPER_ACCESS_PASSWORD?.trim() ?? '';
if (accessPassword && accessPassword.length < 8) {
  throw new Error('REELKEEPER_ACCESS_PASSWORD must have 8 or more characters.');
}
// Same Basic-auth check as apps/server/src/access-control.ts, duplicated because
// the package launcher does not import the server code.
const digest = (value) => createHash('sha256').update(value).digest();
function isAuthorized(header) {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header ?? '');
  if (!match) return false;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  return (
    separator >= 0 &&
    timingSafeEqual(
      digest(decoded.slice(separator + 1)),
      digest(accessPassword),
    )
  );
}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** Resolves true when the backend answers /api/health with 200 within 500 ms. */
function probeHealth() {
  return new Promise((done) => {
    const request = httpRequest(
      {
        host: '127.0.0.1',
        port: backendPort,
        path: '/api/health',
        timeout: 500,
      },
      (response) => {
        response.resume();
        done(response.statusCode === 200);
      },
    );
    request.on('timeout', () => request.destroy());
    request.on('error', () => done(false));
    request.end();
  });
}

// backendStatus: stopped | configuration_required | starting | running | error.
let backend;
let backendStatus = 'stopped';
let stopping = false;
let restarting = false;
/**
 * Starts the backend with library roots and TMDB token taken from the private
 * package settings (falling back to the environment). Without a library root and
 * token it stays in configuration_required. Waits up to ~10 s for the health check.
 */
async function startBackend() {
  const settings = await loadPackageSettings();
  const env = {
    ...process.env,
    MOVIE_LIBRARY_ROOT: settings.libraryRoot || process.env.MOVIE_LIBRARY_ROOT,
    TV_LIBRARY_ROOT: settings.tvLibraryRoot ?? process.env.TV_LIBRARY_ROOT,
    TMDB_ACCESS_TOKEN: settings.token || process.env.TMDB_ACCESS_TOKEN,
  };
  if (!env.MOVIE_LIBRARY_ROOT || !env.TMDB_ACCESS_TOKEN) {
    backendStatus = 'configuration_required';
    return;
  }
  backendStatus = 'starting';
  const child = spawn(
    process.execPath,
    [resolve(root, 'apps/server/dist/supervisor.js')],
    { env, stdio: 'inherit' },
  );
  backend = child;
  child.once('error', (error) => {
    console.error('Unable to start backend:', error.message);
    backendStatus = 'error';
  });
  child.once('exit', (code, signal) => {
    if (backend === child) backend = undefined;
    if (!stopping && !restarting) {
      console.error(`Backend exited (${code ?? signal}).`);
      backendStatus = 'error';
    }
  });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (
      backend !== child ||
      child.exitCode !== null ||
      child.signalCode !== null
    ) {
      backendStatus = 'error';
      return;
    }
    const healthy = await probeHealth();
    if (healthy) {
      backendStatus = 'running';
      return;
    }
    await delay(200);
  }
  backendStatus = 'error';
  console.error('Backend did not become ready; inspect its logs.');
}
/** Stops the backend (SIGTERM, 30 s limit) and starts it again so new settings apply; the exit handler ignores this planned exit. */
async function restartBackend() {
  restarting = true;
  try {
    if (backend) {
      const current = backend;
      await new Promise((done, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Backend shutdown timed out.')),
          30000,
        );
        current.once('exit', () => {
          clearTimeout(timer);
          done();
        });
        if (!current.kill('SIGTERM')) {
          clearTimeout(timer);
          reject(new Error('Unable to stop backend.'));
        }
      });
    }
    await startBackend();
  } finally {
    restarting = false;
  }
}
// A slow first start (database migrations) can outlast the initial wait; the
// live process is promoted to running as soon as it answers its health check.
const statusMonitor = setInterval(async () => {
  const current = backend;
  if (
    !current ||
    restarting ||
    stopping ||
    backendStatus === 'running' ||
    backendStatus === 'configuration_required'
  ) {
    return;
  }
  if (await probeHealth()) {
    if (backend === current && !restarting && !stopping) {
      backendStatus = 'running';
    }
  }
}, 3000);
statusMonitor.unref();

const admin = createAdminHandler({
  getStatus: () => backendStatus,
  restartBackend,
});
await startBackend();

// Request order: authentication, package admin, API proxy, then static files.
const server = createServer(async (req, res) => {
  const rawPath = (req.url ?? '/').split('?')[0];
  if (accessPassword && !isAuthorized(req.headers.authorization)) {
    res
      .writeHead(401, { 'WWW-Authenticate': 'Basic realm="ReelKeeper"' })
      .end();
    return;
  }
  if (rawPath === '/package-admin' || rawPath.startsWith('/package-admin/')) {
    await admin(req, res);
    return;
  }
  if (rawPath === '/api' || rawPath.startsWith('/api/')) {
    const proxy = httpRequest(
      {
        host: '127.0.0.1',
        port: backendPort,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (upstream) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.headers);
        upstream.pipe(res);
      },
    );
    proxy.on('error', (error) => {
      console.error('Backend proxy error:', error.message);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.on('aborted', () => proxy.destroy());
    res.on('close', () => proxy.destroy());
    req.pipe(proxy);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const path = decodeURIComponent(rawPath);
    const segments = path.split('/');
    if (
      path.includes('\\') ||
      segments.some((segment) => segment === '..' || segment.startsWith('.'))
    ) {
      res.writeHead(400).end();
      return;
    }
    // Paths with an extension are assets; anything else is served index.html for the SPA router.
    const requested = extname(path)
      ? resolve(webRoot, `.${path}`)
      : resolve(webRoot, 'index.html');
    const actual = await realpath(requested);
    const rel = relative(webRoot, actual);
    if (
      !rel ||
      rel === '..' ||
      rel.startsWith(`..${sep}`) ||
      !(await stat(actual)).isFile()
    ) {
      res.writeHead(404).end();
      return;
    }
    const data = await readFile(actual);
    res.writeHead(200, {
      'Content-Type': types[extname(actual)] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    if (error instanceof URIError || error?.code === 'ENOENT') {
      res.writeHead(404).end();
      return;
    }
    console.error('Static file error:', error);
    res.writeHead(500).end();
  }
});

/** Idempotent shutdown: closes the web server and asks the backend to stop. */
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  backend?.kill('SIGTERM');
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
server.on('error', (error) => {
  console.error('Web server failed:', error);
  process.exitCode = 1;
  shutdown();
});
server.listen(webPort, '0.0.0.0', () =>
  console.info(
    accessPassword
      ? `ReelKeeper web listening on port ${webPort} with password protection.`
      : `WARNING: ReelKeeper web listening on port ${webPort} without authentication; set REELKEEPER_ACCESS_PASSWORD in reelkeeper.env.`,
  ),
);
