import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveSafeLibraryPath } from './library-paths.js';

describe('resolveSafeLibraryPath', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reelkeeper-paths-'));
    await mkdir(join(root, 'Film (2020)'));
    await writeFile(join(root, 'Film (2020)', 'Film.mkv'), '');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('resolves existing and not-yet-existing paths below the root', async () => {
    const existing = await resolveSafeLibraryPath(root, 'Film (2020)/Film.mkv');
    expect(existing.endsWith(join('Film (2020)', 'Film.mkv'))).toBe(true);
    expect(await resolveSafeLibraryPath(root, 'New/Missing.mkv')).toBe(
      resolve(existing, '..', '..', 'New', 'Missing.mkv'),
    );
  });

  it.each(['', '../outside', 'a//b', './a', 'a/../b', 'a\\b', 'C:/x', 'a\0b'])(
    'rejects the invalid path %j',
    async (path) => {
      await expect(resolveSafeLibraryPath(root, path)).rejects.toThrow(
        'Invalid relative library path',
      );
    },
  );

  it('rejects a file used as an intermediate directory', async () => {
    await expect(
      resolveSafeLibraryPath(root, 'Film (2020)/Film.mkv/child'),
    ).rejects.toThrow('Unsafe library path');
  });

  it('rejects symbolic links in any segment', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'reelkeeper-outside-'));
    try {
      try {
        await symlink(outside, join(root, 'link'), 'junction');
      } catch {
        return;
      }
      await expect(resolveSafeLibraryPath(root, 'link')).rejects.toThrow(
        'Unsafe library path',
      );
      await expect(
        resolveSafeLibraryPath(root, 'link/file.mkv'),
      ).rejects.toThrow('Unsafe library path');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
