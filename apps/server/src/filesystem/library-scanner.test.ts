import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanLibrary, systemDirectoryNames } from './library-scanner.js';

describe('scanLibrary', () => {
  it('prunes system directories at every depth but retains occupied paths', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-scanner-system-'),
    );
    try {
      await mkdir(join(temporaryDirectory, '@eaDir'), { recursive: true });
      await mkdir(join(temporaryDirectory, 'Film', '@EADIR'), {
        recursive: true,
      });
      await mkdir(join(temporaryDirectory, '#recycle'), { recursive: true });
      await writeFile(join(temporaryDirectory, '@eaDir', 'ignored.avi'), '');
      await writeFile(
        join(temporaryDirectory, 'Film', '@EADIR', 'ignored.mkv'),
        '',
      );
      await writeFile(join(temporaryDirectory, '#recycle', 'ignored.mp4'), '');
      await writeFile(join(temporaryDirectory, 'Film', 'Film.mkv'), '');
      await writeFile(
        join(temporaryDirectory, 'Film', 'Film-clearlogo.png'),
        '',
      );

      const scan = await scanLibrary(temporaryDirectory);
      expect(scan.entries).toEqual([
        {
          kind: 'existing_folder',
          folderPath: 'Film',
          videoPaths: ['Film/Film.mkv'],
          companions: ['Film/Film-clearlogo.png'],
        },
      ]);
      expect(scan.existingPaths).toContain('@eaDir');
      expect(scan.existingPaths).toContain('Film/@EADIR');
      expect(scan.existingPaths).not.toContain('@eaDir/ignored.avi');
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('validates configurable directory basenames and always excludes trash', () => {
    expect([
      ...systemDirectoryNames({
        REELKEEPER_SYSTEM_DIRECTORIES: '@eaDir, #recycle, cache',
      }),
    ]).toEqual(['.reelkeeper-trash', '@eadir', '#recycle', 'cache']);
    expect(() =>
      systemDirectoryNames({ REELKEEPER_SYSTEM_DIRECTORIES: '../bad' }),
    ).toThrow('REELKEEPER_SYSTEM_DIRECTORIES');
  });

  it('ignores sample and trailer clips and sample directories', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-scanner-extras-'),
    );
    try {
      await mkdir(join(temporaryDirectory, 'Film (2020)', 'Sample'), {
        recursive: true,
      });
      await writeFile(join(temporaryDirectory, 'Film (2020)', 'Film.mkv'), '');
      await writeFile(
        join(temporaryDirectory, 'Film (2020)', 'Film.sample.mkv'),
        '',
      );
      await writeFile(
        join(temporaryDirectory, 'Film (2020)', 'Sample', 'clip.mkv'),
        '',
      );
      await writeFile(join(temporaryDirectory, 'trailer.mp4'), '');

      expect((await scanLibrary(temporaryDirectory)).entries).toMatchObject([
        { kind: 'existing_folder', videoPaths: ['Film (2020)/Film.mkv'] },
      ]);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('uses configured names when scanning', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-scanner-custom-'),
    );
    vi.stubEnv('REELKEEPER_SYSTEM_DIRECTORIES', '@eaDir,#recycle,cache');
    try {
      await mkdir(join(temporaryDirectory, 'Film', 'cache'), {
        recursive: true,
      });
      await writeFile(
        join(temporaryDirectory, 'Film', 'cache', 'ignored.mkv'),
        '',
      );
      expect((await scanLibrary(temporaryDirectory)).entries).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('scans loose files and arbitrarily nested movie folders', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-scanner-'),
    );
    const libraryRoot = join(temporaryDirectory, 'movies');
    await mkdir(libraryRoot);

    try {
      await writeFile(join(libraryRoot, 'Amber.Coast.2004.mkv'), 'video');
      await writeFile(join(libraryRoot, 'Amber.Coast.2004.en.srt'), 'subtitle');
      await mkdir(join(libraryRoot, 'Existing Movie'));
      await writeFile(
        join(libraryRoot, 'Existing Movie', 'Existing Movie.mkv'),
        'video',
      );
      await writeFile(join(libraryRoot, 'Existing Movie', 'poster.jpg'), 'art');
      await mkdir(join(libraryRoot, 'Nested'));
      await mkdir(join(libraryRoot, 'Nested', 'Child'));
      await writeFile(
        join(libraryRoot, 'Nested', 'Child', 'Hidden.Movie.mkv'),
        'video',
      );

      const result = await scanLibrary(libraryRoot);

      expect(result.entries).toEqual([
        {
          kind: 'loose_file',
          sourcePath: 'Amber.Coast.2004.mkv',
          companions: ['Amber.Coast.2004.en.srt'],
        },
        {
          kind: 'existing_folder',
          folderPath: 'Existing Movie',
          videoPaths: ['Existing Movie/Existing Movie.mkv'],
          companions: ['Existing Movie/poster.jpg'],
        },
        {
          kind: 'existing_folder',
          folderPath: 'Nested/Child',
          videoPaths: ['Nested/Child/Hidden.Movie.mkv'],
          companions: [],
        },
      ]);
      expect(result.existingPaths).toContain(
        'Existing Movie/Existing Movie.mkv',
      );
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('reports an unreadable root instead of silently returning an empty scan', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-scanner-'),
    );
    const missingRoot = join(temporaryDirectory, 'missing');

    try {
      await expect(scanLibrary(missingRoot)).rejects.toThrow();
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });
});
