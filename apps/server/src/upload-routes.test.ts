import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './index.js';

describe('library attachment upload', () => {
  const setup = async () => {
    const libraryRoot = await mkdtemp(join(tmpdir(), 'reelkeeper-upload-'));
    await mkdir(join(libraryRoot, 'Movie (2020)'));
    await writeFile(join(libraryRoot, 'Movie (2020)', 'Movie (2020).mkv'), 'v');
    await writeFile(join(libraryRoot, 'loose.mkv'), 'v');
    return { libraryRoot, server: createServer({ libraryRoot }) };
  };
  const upload = (
    server: ReturnType<typeof createServer>,
    videoPath: string,
    name: string,
    body = 'subtitle',
  ) =>
    server.inject({
      method: 'POST',
      url: `/api/library/upload?videoPath=${encodeURIComponent(videoPath)}&name=${encodeURIComponent(name)}`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: body,
    });

  it('stores the file next to the video and never overwrites', async () => {
    const { libraryRoot, server } = await setup();
    try {
      const first = await upload(
        server,
        'Movie (2020)/Movie (2020).mkv',
        'Movie (2020).it.srt',
      );
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual({
        path: 'Movie (2020)/Movie (2020).it.srt',
      });
      expect(
        await readFile(
          join(libraryRoot, 'Movie (2020)', 'Movie (2020).it.srt'),
          'utf8',
        ),
      ).toBe('subtitle');

      const second = await upload(
        server,
        'Movie (2020)/Movie (2020).mkv',
        'Movie (2020).it.srt',
        'other',
      );
      expect(second.statusCode).toBe(409);
      expect(second.json()).toMatchObject({ code: 'destination_exists' });
      expect((await readdir(join(libraryRoot, 'Movie (2020)'))).sort()).toEqual(
        ['Movie (2020).it.srt', 'Movie (2020).mkv'],
      );
    } finally {
      await server.close();
      await rm(libraryRoot, { recursive: true, force: true });
    }
  });

  it('rejects unsafe names, video files, and root-level videos', async () => {
    const { libraryRoot, server } = await setup();
    try {
      const video = 'Movie (2020)/Movie (2020).mkv';
      for (const name of ['../x.srt', 'a/b.srt', '.hidden', 'clip.mkv']) {
        expect((await upload(server, video, name)).statusCode).toBe(400);
      }
      expect((await upload(server, 'loose.mkv', 'a.srt')).statusCode).toBe(409);
      expect(
        (await upload(server, 'Movie (2020)/missing.mkv', 'a.srt')).statusCode,
      ).toBe(404);
    } finally {
      await server.close();
      await rm(libraryRoot, { recursive: true, force: true });
    }
  });
});
