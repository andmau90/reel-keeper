import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './index.js';

describe('library media preview endpoint', () => {
  it('serves safe images and rejects everything else', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reelkeeper-media-'));
    const outside = await mkdtemp(join(tmpdir(), 'reelkeeper-outside-'));
    await mkdir(join(root, 'Film (2000)'));
    await writeFile(join(root, 'Film (2000)', 'poster.jpg'), 'jpg-bytes');
    await writeFile(join(root, 'Film (2000)', 'fanart.png'), 'png-bytes');
    await writeFile(join(root, 'Film (2000)', 'Film.nfo'), '<movie/>');
    await writeFile(join(outside, 'secret.jpg'), 'secret');
    let linked = true;
    try {
      await symlink(outside, join(root, 'link'), 'dir');
    } catch {
      linked = false;
    }
    const server = createServer({ libraryRoot: root });
    const get = (path: string) =>
      server.inject({
        method: 'GET',
        url: `/api/library/media?path=${encodeURIComponent(path)}`,
      });
    try {
      const poster = await get('Film (2000)/poster.jpg');
      expect(poster.statusCode).toBe(200);
      expect(poster.headers['content-type']).toBe('image/jpeg');
      expect(poster.body).toBe('jpg-bytes');
      expect(
        (await get('Film (2000)/fanart.png')).headers['content-type'],
      ).toBe('image/png');
      expect((await get('Film (2000)/Film.nfo')).statusCode).toBe(404);
      expect((await get('../secret.jpg')).statusCode).toBe(404);
      expect((await get('Film (2000)/missing.jpg')).statusCode).toBe(404);
      if (linked) expect((await get('link/secret.jpg')).statusCode).toBe(404);
      expect(
        (await server.inject({ method: 'GET', url: '/api/library/media' }))
          .statusCode,
      ).toBe(404);
    } finally {
      await server.close();
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
