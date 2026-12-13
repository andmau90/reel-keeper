import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const port = address.port;
  await new Promise<void>((done, reject) =>
    server.close((error) => (error ? reject(error) : done())),
  );
  return port;
}

describe('Synology package launcher', () => {
  it('requires the access password on every route when configured', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reelkeeper-spk-auth-'));
    let child;
    try {
      await mkdir(join(dir, 'web'), { recursive: true });
      await writeFile(join(dir, 'web', 'index.html'), 'test');
      for (const name of [
        'launcher.mjs',
        'package-admin.mjs',
        'package-admin.html',
      ]) {
        await writeFile(
          join(dir, name),
          await readFile(resolve('deploy/synology/spk', name)),
        );
      }
      const backendPort = await freePort();
      let webPort = await freePort();
      while (webPort === backendPort) webPort = await freePort();
      child = spawn(process.execPath, [join(dir, 'launcher.mjs')], {
        env: {
          ...process.env,
          MOVIE_LIBRARY_ROOT: '',
          TMDB_ACCESS_TOKEN: '',
          REELKEEPER_ACCESS_PASSWORD: 'long-enough-secret',
          REELKEEPER_PORT: String(backendPort),
          REELKEEPER_SPK_WEB_PORT: String(webPort),
          REELKEEPER_SPK_VAR: dir,
          REELKEEPER_DATA_DIR: join(dir, 'data'),
        },
        stdio: 'pipe',
      });
      const base = `http://127.0.0.1:${webPort}`;
      let response;
      for (let attempt = 0; attempt < 50 && !response; attempt++) {
        try {
          response = await fetch(`${base}/`);
        } catch {
          await delay(50);
        }
      }
      expect(response?.status).toBe(401);
      expect(response?.headers.get('www-authenticate')).toContain('Basic');
      const wrong = `Basic ${Buffer.from('user:wrong-password').toString('base64')}`;
      expect(
        (await fetch(`${base}/`, { headers: { Authorization: wrong } })).status,
      ).toBe(401);
      expect((await fetch(`${base}/package-admin/api`)).status).toBe(401);
      const valid = `Basic ${Buffer.from('user:long-enough-secret').toString('base64')}`;
      const allowed = await fetch(`${base}/`, {
        headers: { Authorization: valid },
      });
      expect(allowed.status).toBe(200);
      expect(await allowed.text()).toBe('test');
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('starts administration without configuration and saves initial settings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reelkeeper-spk-setup-'));
    let child;
    let backendPort;
    try {
      await mkdir(join(dir, 'web'), { recursive: true });
      await mkdir(join(dir, 'data'));
      await mkdir(join(dir, 'library'));
      await mkdir(join(dir, 'apps', 'server', 'dist'), { recursive: true });
      await writeFile(join(dir, 'web', 'index.html'), 'test');
      await writeFile(
        join(dir, 'apps', 'server', 'dist', 'supervisor.js'),
        `const http = require('node:http');
         const server = http.createServer((req, res) => {
           res.end('ok');
           if (req.url === '/shutdown') server.close();
         });
         server.listen(Number(process.env.REELKEEPER_PORT), '127.0.0.1');`,
      );
      for (const name of [
        'launcher.mjs',
        'package-admin.mjs',
        'package-admin.html',
      ]) {
        await writeFile(
          join(dir, name),
          await readFile(resolve('deploy/synology/spk', name)),
        );
      }
      backendPort = await freePort();
      let webPort = await freePort();
      while (webPort === backendPort) webPort = await freePort();
      child = spawn(process.execPath, [join(dir, 'launcher.mjs')], {
        env: {
          ...process.env,
          MOVIE_LIBRARY_ROOT: '',
          TMDB_ACCESS_TOKEN: '',
          REELKEEPER_PORT: String(backendPort),
          REELKEEPER_SPK_WEB_PORT: String(webPort),
          REELKEEPER_SPK_VAR: dir,
          REELKEEPER_DATA_DIR: join(dir, 'data'),
        },
        stdio: 'pipe',
      });
      const base = `http://127.0.0.1:${webPort}`;
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          const response = await fetch(`${base}/package-admin/api`);
          expect((await response.json()).status).toBe('configuration_required');
          ready = true;
          break;
        } catch {
          await delay(50);
        }
      }
      expect(ready).toBe(true);
      const response = await fetch(`${base}/package-admin/api`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({
          approved: true,
          libraryRoot: join(dir, 'library'),
          token: 'initial-test-token',
          autostart: true,
        }),
      });
      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe('running');
      expect((await fetch(`${base}/api/health`)).status).toBe(200);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        try {
          await fetch(`http://127.0.0.1:${backendPort}/shutdown`);
        } catch {
          // The backend may not have started.
        }
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('serves UI, proxies API and blocks private files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reelkeeper-spk-test-'));
    let child;
    let backendPort;
    try {
      await mkdir(join(dir, 'web', 'assets'), { recursive: true });
      await mkdir(join(dir, 'apps', 'server', 'dist'), { recursive: true });
      await writeFile(join(dir, 'web', 'index.html'), 'test ui');
      await writeFile(join(dir, 'web', 'assets', 'app.js'), 'test js');
      await writeFile(join(dir, 'web', '.env'), 'private');
      await writeFile(join(dir, 'secret.txt'), 'private');
      await writeFile(
        join(dir, 'apps', 'server', 'dist', 'supervisor.js'),
        `
        const http = require('node:http');
        const server = http.createServer((req, res) => {
          if (req.url === '/shutdown') { res.end(); server.close(); return; }
          req.pipe(res);
        });
        server.listen(Number(process.env.REELKEEPER_PORT), '127.0.0.1');
        process.on('SIGTERM', () => server.close());
        setInterval(() => { if (process.ppid === 1) process.exit(0); }, 1000).unref();
      `,
      );
      await writeFile(
        join(dir, 'launcher.mjs'),
        await readFile(resolve('deploy/synology/spk/launcher.mjs')),
      );
      await writeFile(
        join(dir, 'package-admin.mjs'),
        await readFile(resolve('deploy/synology/spk/package-admin.mjs')),
      );
      await writeFile(
        join(dir, 'package-admin.html'),
        await readFile(resolve('deploy/synology/spk/package-admin.html')),
      );
      await mkdir(join(dir, 'data'));
      await mkdir(join(dir, 'library'));
      await mkdir(join(dir, 'logs'));
      await writeFile(
        join(dir, 'logs', 'reelkeeper.log'),
        'migration 009\nprivate-test-token',
      );
      backendPort = await freePort();
      let webPort = await freePort();
      while (webPort === backendPort) webPort = await freePort();
      child = spawn(process.execPath, [join(dir, 'launcher.mjs')], {
        env: {
          ...process.env,
          REELKEEPER_PORT: String(backendPort),
          REELKEEPER_SPK_WEB_PORT: String(webPort),
          REELKEEPER_SPK_VAR: dir,
          REELKEEPER_DATA_DIR: join(dir, 'data'),
          MOVIE_LIBRARY_ROOT: join(dir, 'library'),
          TMDB_ACCESS_TOKEN: 'private-test-token',
        },
        stdio: 'pipe',
      });
      const base = `http://127.0.0.1:${webPort}`;
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          const response = await fetch(`${base}/api/check`, {
            method: 'POST',
            body: 'ok',
          });
          if (response.status === 200) {
            expect(await response.text()).toBe('ok');
            ready = true;
            break;
          }
        } catch {
          // Wait for the child process to listen.
        }
        await delay(50);
      }
      expect(ready).toBe(true);
      expect(await (await fetch(`${base}/library`)).text()).toBe('test ui');
      expect(await (await fetch(`${base}/assets/app.js`)).text()).toBe(
        'test js',
      );
      expect((await fetch(`${base}/.env`)).status).toBe(400);
      expect((await fetch(`${base}/%2e%2e%2fsecret.txt`)).status).toBe(400);
      expect((await fetch(`${base}/reelkeeper.env`)).status).toBe(404);
      const settings = await (await fetch(`${base}/package-admin/api`)).json();
      expect(settings).toMatchObject({
        libraryRoot: join(dir, 'library'),
        tokenConfigured: true,
        autostart: true,
      });
      expect(JSON.stringify(settings)).not.toContain('private-test-token');
      const logs = await (await fetch(`${base}/package-admin/api/log`)).json();
      expect(logs.log).toContain('migration 009');
      expect(logs.log).not.toContain('private-test-token');
      expect(
        (
          await fetch(`${base}/package-admin/api`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: 'http://example.invalid',
            },
            body: '{}',
          })
        ).status,
      ).toBe(403);
      const saved = await fetch(`${base}/package-admin/api`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: base,
        },
        body: JSON.stringify({
          approved: true,
          libraryRoot: join(dir, 'library'),
          token: '',
          autostart: false,
        }),
      });
      expect(saved.status).toBe(200);
      expect(
        (await (await fetch(`${base}/package-admin/api`)).json()).autostart,
      ).toBe(false);
      const config = await readFile(join(dir, 'package-settings.json'), 'utf8');
      expect(JSON.parse(config).token).toBe('private-test-token');
      expect(await readFile(join(dir, 'autostart'), 'utf8')).toBe('false\n');
      expect((await fetch(`${base}/package-settings.json`)).status).toBe(404);
      await mkdir(join(dir, 'series'));
      await mkdir(join(dir, 'library', 'nested'));
      const post = (tvLibraryRoot) =>
        fetch(`${base}/package-admin/api`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: base },
          body: JSON.stringify({
            approved: true,
            libraryRoot: join(dir, 'library'),
            tvLibraryRoot,
            token: '',
            autostart: false,
          }),
        });
      expect((await post(join(dir, 'library', 'nested'))).status).toBe(400);
      expect((await post(join(dir, 'series'))).status).toBe(200);
      expect(
        (await (await fetch(`${base}/package-admin/api`)).json()).tvLibraryRoot,
      ).toBe(join(dir, 'series'));
      expect((await post(join(dir, 'library'))).status).toBe(200);
      expect(
        (await (await fetch(`${base}/package-admin/api`)).json()).tvLibraryRoot,
      ).toBe('');
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        try {
          await fetch(`http://127.0.0.1:${backendPort}/shutdown`);
        } catch {
          // The backend may already have exited.
        }
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
});
