import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyMigrations, openDatabase } from './connection.js';

describe('openDatabase', () => {
  it('logs and propagates migration failures without recording a failed migration', async () => {
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-migration-failure-'),
    );
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      const database = openDatabase(temporaryDirectory);
      try {
        database
          .prepare("DELETE FROM schema_migrations WHERE version = '009'")
          .run();
        expect(() => applyMigrations(database)).toThrow();
        expect(error).toHaveBeenCalledWith('Database migration 009 failed.');
        expect(
          database
            .prepare(
              "SELECT version FROM schema_migrations WHERE version = '009'",
            )
            .get(),
        ).toBeUndefined();
      } finally {
        database.close();
      }
    } finally {
      info.mockRestore();
      error.mockRestore();
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('creates the schema and applies each migration once', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), 'reelkeeper-database-'),
    );
    const dataDirectory = join(temporaryDirectory, 'data');

    try {
      const firstConnection = openDatabase(dataDirectory);
      try {
        expect(
          firstConnection
            .prepare('SELECT version FROM schema_migrations')
            .all(),
        ).toEqual([
          { version: '001' },
          { version: '002' },
          { version: '003' },
          { version: '004' },
          { version: '005' },
          { version: '006' },
          { version: '007' },
          { version: '008' },
          { version: '009' },
        ]);
        expect(
          firstConnection
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'operations'",
            )
            .get(),
        ).toEqual({ name: 'operations' });
        expect(
          firstConnection
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'movie_metadata_state'",
            )
            .get(),
        ).toEqual({ name: 'movie_metadata_state' });
        for (const name of ['media_overrides', 'recognition_jobs']) {
          expect(
            firstConnection
              .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
              )
              .get(name),
          ).toEqual({ name });
        }
      } finally {
        firstConnection.close();
      }

      const secondConnection = openDatabase(dataDirectory);
      try {
        expect(
          secondConnection
            .prepare('SELECT COUNT(*) AS count FROM schema_migrations')
            .get(),
        ).toEqual({ count: 9 });
        expect(info).toHaveBeenCalledTimes(18);
        expect(info).toHaveBeenCalledWith('Database migration 009 started.');
        expect(info).toHaveBeenCalledWith('Database migration 009 applied.');
      } finally {
        secondConnection.close();
      }
    } finally {
      info.mockRestore();
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });
});
