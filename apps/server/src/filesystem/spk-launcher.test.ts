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
  await new Promise((done, reject) =>
    server.close((error) => (error ? reject(error) : done())),
  );
  return port;
}

describe('Synology package launcher', () => {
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
      backendPort = await freePort();
      let webPort = await freePort();
      while (webPort === backendPort) webPort = await freePort();
      child = spawn(process.execPath, [join(dir, 'launcher.mjs')], {
        env: {
          ...process.env,
          REELKEEPER_PORT: String(backendPort),
          REELKEEPER_SPK_WEB_PORT: String(webPort),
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
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        try {
          await fetch(`http://127.0.0.1:${backendPort}/shutdown`);
        } catch {
          child.kill('SIGTERM');
        }
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
});
