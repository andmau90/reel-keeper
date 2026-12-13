/**
 * Process supervisor: forks server.js and restarts it when it exits with code
 * 75 (the restart-request code). A 'shutdown' IPC message or signal stops the
 * worker gracefully; with --watch, rebuilt JS/JSON files trigger a restart.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { watch, type FSWatcher } from 'node:fs';

let child: ChildProcess;
let stopping = false;
// Must match the exit code used by server.ts when a restart is requested.
const restartExitCode = 75;
const watchers: FSWatcher[] = [];
let changeTimer: ReturnType<typeof setTimeout> | undefined;

const closeWatchers = () => {
  if (changeTimer) clearTimeout(changeTimer);
  for (const watcher of watchers) watcher.close();
};

const start = () => {
  child = fork(fileURLToPath(new URL('./server.js', import.meta.url)), [], {
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, REELKEEPER_SUPERVISED: '1' },
  });
  child.once('error', (error) => {
    console.error('ReelKeeper worker could not start:', error);
    closeWatchers();
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    if (!stopping && code === restartExitCode) {
      start();
    } else {
      closeWatchers();
      if (!stopping && (code !== 0 || signal)) {
        console.error(
          'ReelKeeper worker stopped unexpectedly; check the startup logs.',
        );
      }
      process.exitCode = stopping ? (process.exitCode ?? 0) : (code ?? 1);
      if (process.connected) process.disconnect();
    }
  });
};

const stop = () => {
  if (stopping) return;
  stopping = true;
  closeWatchers();
  if (child.connected) {
    child.send({ type: 'shutdown' }, (error) => {
      if (error) {
        console.error('Could not request graceful worker shutdown:', error);
        process.exitCode = 1;
      }
    });
  }
};

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.on('message', (message: unknown) => {
  if (
    message &&
    typeof message === 'object' &&
    'type' in message &&
    message.type === 'shutdown'
  )
    stop();
});
process.once('disconnect', stop);
start();

if (process.argv.includes('--watch')) {
  for (const directory of [
    './',
    '../../../packages/core/dist/',
    '../../../packages/shared/dist/',
  ]) {
    const watcher = watch(
      new URL(directory, import.meta.url),
      { recursive: true },
      (_event, filename) => {
        if (!filename?.endsWith('.js') && !filename?.endsWith('.json')) return;
        if (changeTimer) clearTimeout(changeTimer);
        changeTimer = setTimeout(() => {
          if (!stopping && child.connected) {
            child.send({ type: 'restart' }, (error) => {
              if (error) console.error('Development restart failed:', error);
            });
          }
        }, 300);
      },
    );
    watcher.on('error', (error) => {
      console.error('Development file watcher failed:', error);
      stop();
      process.exitCode = 1;
    });
    watchers.push(watcher);
  }
}
