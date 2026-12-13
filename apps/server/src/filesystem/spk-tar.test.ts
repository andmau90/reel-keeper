import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('Synology package archive writer', () => {
  it('writes archives that tar extracts, including long paths', async () => {
    const { createTar, gzipTar } = await import(
      pathToFileURL(resolve('deploy/synology/spk-tar.mjs')).href
    );
    const dir = await mkdtemp(join(tmpdir(), 'reelkeeper-tar-'));
    try {
      const longDirectory = `${'d'.repeat(60)}/${'e'.repeat(60)}`;
      const archive = gzipTar(
        createTar(
          [
            { name: 'app', type: 'dir', mode: 0o755 },
            {
              name: `app/${longDirectory}/file.txt`,
              type: 'file',
              mode: 0o644,
              data: Buffer.from('ciao'),
            },
          ],
          1_700_000_000,
        ),
      );
      const file = join(dir, 'test.tgz');
      await writeFile(file, archive);
      execFileSync('tar', ['-xzf', file, '-C', dir]);
      expect(
        await readFile(join(dir, 'app', longDirectory, 'file.txt'), 'utf8'),
      ).toBe('ciao');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
