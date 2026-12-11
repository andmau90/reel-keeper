import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

describe('server supervisor', () => {
  it('replaces the worker, closes SSE, applies saved settings and shuts down without an orphan', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-restart-'),
    );
    const libraryRoot = join(temporaryDirectory, 'movies');
    await mkdir(libraryRoot);
    const listener = createServer();
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const address = listener.address();
    if (!address || typeof address === 'string')
      throw new Error('No test port');
    const port = address.port;
    await new Promise<void>((resolve, reject) =>
      listener.close((error) => (error ? reject(error) : resolve())),
    );
    const base = `http://127.0.0.1:${port}`;
    const child = fork(
      fileURLToPath(new URL('../dist/supervisor.js', import.meta.url)),
      [],
      {
        execArgv: [],
        env: {
          ...process.env,
          REELKEEPER_DATA_DIR: join(temporaryDirectory, 'data'),
          MOVIE_LIBRARY_ROOT: libraryRoot,
          REELKEEPER_HOST: '127.0.0.1',
          REELKEEPER_PORT: String(port),
          WATCHER_POLL_INTERVAL_SECONDS: '5',
          WATCHER_STABILITY_SECONDS: '15',
          TMDB_ACCESS_TOKEN: 'synthetic-restart-test-token',
        },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      },
    );
    let logs = '';
    child.stdout?.on('data', (text: Buffer) => {
      logs += text.toString();
    });
    child.stderr?.on('data', (text: Buffer) => {
      logs += text.toString();
    });
    const waitForInstance = async (previous?: string): Promise<string> => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null)
          throw new Error(`Supervisor exited: ${logs}`);
        try {
          const response = await fetch(`${base}/api/server/instance`, {
            signal: AbortSignal.timeout(1000),
          });
          const body = (await response.json()) as { instanceId: string };
          if (response.ok && body.instanceId !== previous)
            return body.instanceId;
        } catch (error) {
          if (attempt === 99) throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`Server did not restart: ${logs}`);
    };
    const streamController = new AbortController();
    try {
      const original = await waitForInstance();
      const events = await fetch(`${base}/api/events`, {
        signal: streamController.signal,
      });
      expect(events.status).toBe(200);
      const reader = events.body!.getReader();
      await reader.read();
      const update = await fetch(`${base}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          libraryRoot,
          pollIntervalSeconds: 8,
          stabilitySeconds: 17,
          approved: true,
        }),
      });
      expect(update.status).toBe(200);
      expect((await update.json()).restartAvailable).toBe(true);
      const restart = await fetch(`${base}/api/server/restart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved: true }),
      });
      expect(restart.status).toBe(202);
      expect((await restart.json()).instanceId).toBe(original);
      const next = await waitForInstance(original);
      expect(next).not.toBe(original);
      const settings = await (await fetch(`${base}/api/settings`)).json();
      expect(settings.active.pollIntervalSeconds).toBe(8);
      expect(settings.active.stabilitySeconds).toBe(17);
      expect(settings.restartRequired).toBe(false);
      // The old SSE response must end instead of keeping server.close pending.
      while (!(await reader.read()).done) {
        /* drain remaining events */
      }
    } finally {
      streamController.abort();
      if (child.exitCode === null && child.connected) {
        const exited = once(child, 'exit');
        child.send({ type: 'shutdown' });
        await exited;
      }
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
    await expect(
      fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }),
    ).rejects.toThrow();
  }, 20_000);
});
