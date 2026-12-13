# ReelKeeper development and operations

## Requirements

- Node.js 22.13.1 or later;
- pnpm 12.21.0;
- network access to TMDB for real metadata searches;
- a writable movie library;
- a data directory outside the movie library.

The repository declares pnpm in `package.json` and contains
`pnpm-lock.yaml`.

## Install

From the repository root:

```powershell
pnpm install --frozen-lockfile
```

On Windows, if pnpm is not on `PATH`, install the declared version:

```powershell
npm install --global pnpm@12.21.0
```

Do not use `npm install` for this workspace. It contains pnpm workspace
references such as `workspace:*`.

## Environment configuration

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Required variables:

| Variable              | Purpose                                |
| --------------------- | -------------------------------------- |
| `TMDB_ACCESS_TOKEN`   | TMDB Bearer/read access token          |
| `REELKEEPER_DATA_DIR` | SQLite and reversible backup directory |
| `MOVIE_LIBRARY_ROOT`  | movie library root                     |
| `TV_LIBRARY_ROOT`     | optional separate TV library root      |

Optional variables:

| Variable                           | Default           | Purpose                                      |
| ---------------------------------- | ----------------- | -------------------------------------------- |
| `REELKEEPER_HOST`                  | `127.0.0.1`       | API listener host                            |
| `REELKEEPER_PORT`                  | `3000`            | API listener port                            |
| `WATCHER_POLL_INTERVAL_SECONDS`    | `5`               | scan interval                                |
| `WATCHER_STABILITY_SECONDS`        | `15`              | required stable time                         |
| `REELKEEPER_SYSTEM_DIRECTORIES`    | `@eaDir,#recycle` | directory basenames excluded from every scan |
| `REELKEEPER_ENABLE_MOVIE_DELETION` | `false`           | enable whole-movie removal                   |
| `REELKEEPER_ACCESS_PASSWORD`       | unset             | HTTP Basic password (8+ characters)          |
| `REELKEEPER_ALLOW_REMOTE`          | `false`           | permit a non-loopback `REELKEEPER_HOST`      |

A `REELKEEPER_HOST` that is not loopback (`127.x`, `::1`, `localhost`) is
refused at startup unless `REELKEEPER_ALLOW_REMOTE=true` and
`REELKEEPER_ACCESS_PASSWORD` are both set. With a password, every endpoint but
`/api/health` requires HTTP Basic authentication over HTTP; terminate TLS at a
reverse proxy before exposing the server to an untrusted network.

`REELKEEPER_SYSTEM_DIRECTORIES` is a comma-separated list of directory names,
not paths or glob patterns. Matching ignores case and prunes each matching
directory at any depth. Set the complete list to include additional names,
for example `REELKEEPER_SYSTEM_DIRECTORIES="@eaDir,#recycle,cache"`;
`.reelkeeper-trash` is always excluded regardless of this setting. Restart
the server after changing the environment. Previously indexed entries in
newly excluded directories become missing on the next watcher scan.

Example Windows development values:

```dotenv
TMDB_ACCESS_TOKEN=replace-me
REELKEEPER_DATA_DIR=C:\Users\you\AppData\Local\ReelKeeper\data
MOVIE_LIBRARY_ROOT=C:\Users\you\Downloads\Videoteca
REELKEEPER_HOST=127.0.0.1
REELKEEPER_PORT=3000
WATCHER_POLL_INTERVAL_SECONDS=5
WATCHER_STABILITY_SECONDS=15
```

Use a dedicated local test library. `REELKEEPER_DATA_DIR` must not be inside
`MOVIE_LIBRARY_ROOT`.

Never commit `.env` or share a real TMDB token.

Whole-movie removal is hidden and its API endpoint is disabled by default.
Set `REELKEEPER_ENABLE_MOVIE_DELETION=true` and restart the server to enable
it. The existing confirmation remains required; removal moves the whole movie
folder (or a loose movie and its linked files) to reversible trash. Removing
individual files remains available independently of this setting.

If a video is deleted outside ReelKeeper, the next watcher scan marks its
inbox record as missing and it disappears from the Library when refreshed.
ReelKeeper does not delete remaining files in the folder or create a history
entry for that external deletion; its undo cannot restore the video.

### Preferences saved from the UI

The Settings page (`/settings`, **Impostazioni**) can save the library root,
watcher polling/stability times, and a replacement TMDB token. All server changes
require explicit confirmation and a server restart; the UI distinguishes
active settings from saved values awaiting restart. Appearance remains a
browser-local preference applied immediately.

Use **Salva impostazioni** in the Impostazioni page heading to save changes.
When saved values need a restart, the page shows a warning at the top and the
**Riavvia** button beside **Salva impostazioni**. It restarts the server using
the saved values, waits for a new instance, and verifies that the settings are
active before reloading. After 90 seconds it shows an explicit timeout; check the logs rather
than assuming success. Leaving the page cancels browser polling, not an already
accepted restart.

`pnpm --filter @reelkeeper/server start`, `pnpm dev:server`, and the updated
Synology service launch `dist/supervisor.js`. It keeps a stable parent PID and
starts a replacement worker only after an explicitly requested, successful
shutdown. Unexpected exits and startup failures stop the supervisor instead of
entering a restart loop. Direct `node dist/server.js` remains supported but has
no UI restart capability. Update/restart an existing deployment once manually
to enable the supervisor.

Server overrides are stored atomically in
`REELKEEPER_DATA_DIR/runtime-settings.json`, not written into `.env`. Saved values
take precedence over the corresponding environment values on server startup.
An omitted replacement token preserves the saved token, or uses the environment
token if none has been saved. Token validity with TMDB is not checked at save
time. Host, port, and data directory remain controlled by the environment and
are shown read-only. The standalone `recognize` CLI still uses its environment
token, independently of server preferences.

**Treat runtime-settings.json as a secret:** a replaced token is stored in this
file without encryption and is never returned by the settings API. Files are
created with owner-only permissions on POSIX. On Windows, restrict the data
directory's ACL to the service account and trusted administrators. The file and
its temporary write files are ignored by Git. Synology backups include this
file when present, so protect backup archives and restore it alongside SQLite.

The library root can change only with an empty database. It must be an existing
absolute directory, not a symlink, and must not overlap the data directory.
The database records its library root and checks ownership again at startup:
if the old watcher records items after a switch was saved, startup refuses to
associate those records with another library. Cancel the switch before
restarting, or stop the service and restore `libraryRoot` in the overrides file
to the previous path. Preserve any token in that file. For an already populated
library, use a separate data directory and configure its library through the
environment; do not copy the old database into it.

The settings API has no built-in authentication. Keep the API on loopback and
apply access control at the reverse proxy before exposing the UI remotely.

## Local development

Open one terminal for the API:

```powershell
pnpm dev:server
```

This builds the server and its workspace dependencies, then watches TypeScript
changes and automatically restarts the API when compiled JavaScript/JSON changes
in the server, shared, or core output directories.
Changes in `packages/core` and `packages/shared` are rebuilt too. The server
loads the root `.env` on every restart. Restart this command after changing
`.env` or SQL migrations. Press Ctrl+C to stop both processes.
Production startup remains `pnpm --filter @reelkeeper/server start`.

Open another terminal for Vite:

```powershell
pnpm --filter @reelkeeper/web exec vite
```

Vite proxies `/api` to `http://127.0.0.1:3000` by default. If 5173 is occupied,
Vite may select another port and print it in the terminal.

To change the API target:

```powershell
$env:REELKEEPER_API_TARGET="http://127.0.0.1:3000"
pnpm --filter @reelkeeper/web exec vite
```

Useful API checks:

```powershell
curl.exe http://127.0.0.1:3000/api/health
curl.exe http://127.0.0.1:3000/api/inbox
curl.exe http://127.0.0.1:3000/api/library
curl.exe http://127.0.0.1:3000/api/history
```

## Build and validation

Full workspace build:

```powershell
pnpm run build
```

It type-checks the workspace and builds `apps/web/dist`.

Type check:

```powershell
pnpm typecheck
```

Test suite:

```powershell
pnpm test
```

Lint:

```powershell
pnpm lint
```

Formatting check:

```powershell
pnpm format:check
```

Apply formatting:

```powershell
pnpm format
```

Tests are Vitest files kept beside the implementation and in package source
folders.

## Dry-run placement

The CLI reads `apps/server/examples/loose-file.json`:

```powershell
pnpm plan:dry-run
```

Equivalent direct commands:

```powershell
pnpm --filter @reelkeeper/server build
pnpm --filter @reelkeeper/server dry-run -- apps/server/examples/loose-file.json
```

Dry-run plans never perform moves or writes. Review the returned reason when
status is `review`.

## Recognizer CLI

Build and run:

```powershell
pnpm --filter @reelkeeper/server build
pnpm --filter @reelkeeper/server recognize -- "Amber Coast 2004.mkv"
```

The recognizer prints ranked candidates and review status. It does not move,
rename, or write files.

## Data layout

A normal local setup:

```text
MOVIE_LIBRARY_ROOT/
├── Movie (2024)/poster.jpg
├── Movie (2024)/Movie (2024).mkv
└── loose-video.mkv

REELKEEPER_DATA_DIR/
├── reelkeeper.sqlite
├── reelkeeper.sqlite-shm
├── reelkeeper.sqlite-wal
├── runtime-settings.json       # optional, may contain a secret TMDB token
└── backups/
    └── <batch>/<operation>.bak
```

SQLite database and write backups must remain outside the library. Do not point
`REELKEEPER_DATA_DIR` at a subdirectory of `MOVIE_LIBRARY_ROOT`.

## Migrations

Migrations are SQL files in `apps/server/migrations`:

```text
001_initial.sql
002_operation_write_backups.sql
003_inbox_items.sql
004_movie_metadata_state.sql
005_metadata_state_history.sql
006_move_history.sql
007_tv_series.sql
008_organized_inbox_items.sql
009_readiness_controls.sql
```

The database opens, records pending migrations, and applies them inside
transactions. Applied versions are stored in `schema_migrations`.
The server logs the start, successful application, or failure of each pending
migration by version. Already applied migrations are not logged again. The
Synology service writes these messages to its protected application log.

Use the database migration mechanism rather than editing the SQLite file
manually.

## Safety and approval behavior

Automatic scanning and recognition do not modify the library. Metadata editing
and undo require `approved: true` through the API. The filesystem executor:

- validates relative paths;
- prevents traversal outside the library;
- refuses symlinks;
- records operations before execution;
- creates backups for existing NFO/artwork files;
- compares hashes before undo;
- reverses a failed batch when possible.

Do not treat a successful undo as safe if the API reports
`partial_undo`; inspect the batch error and filesystem state.

## Synology deployment

An experimental DSM 7 DS218play SPK builder is documented in
`deploy/synology/spk/README.md`. It exposes an unauthenticated HTTP application
on port 3001 and must be restricted to a trusted network. It has not been
validated on a DSM device.

Build on a compatible workstation:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @reelkeeper/server build
pnpm --filter @reelkeeper/web build
```

Do not copy Windows `node_modules` to a NAS. Reinstall production dependencies
on the NAS so native modules match Linux ARM64:

```sh
pnpm install --prod --frozen-lockfile --filter @reelkeeper/server...
```

Deployment helpers are under `deploy/synology`:

- `reelkeeper-service.sh`: start/stop/status;
- `runtime-check.sh`: Node/architecture/native SQLite validation;
- `backup.sh`: consistent application backup;
- `reelkeeper.env.example`: environment template.

The API must remain bound to loopback and must not be exposed directly to the
LAN. Use HTTPS and an access-controlled reverse proxy if remote UI access is
required.

## Troubleshooting

### `Cannot read properties of null (reading 'matches')`

Do not run `npm install` in this pnpm workspace. Install pnpm and retry:

```powershell
npm install --global pnpm@12.21.0
pnpm install --frozen-lockfile
```

### `corepack` is not recognized

The repository scripts no longer need Corepack on Windows. Use `pnpm` directly:

```powershell
pnpm run build
pnpm test
```

### Port 3000 is in use

Inspect the listener:

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen
```

If the process is the ReelKeeper server, keep it; otherwise stop only that
specific process or change `REELKEEPER_PORT` before restarting.

### Vite uses 5174 or another port

Port 5173 was occupied. Open the URL printed by Vite. It continues to proxy API
requests to port 3000 unless `REELKEEPER_API_TARGET` is changed.

### Server refuses to start

Check:

- `.env` exists in the workspace root;
- `TMDB_ACCESS_TOKEN` is not empty;
- `REELKEEPER_DATA_DIR` is accessible;
- `MOVIE_LIBRARY_ROOT` is an existing directory;
- data and library roots are different;
- port 3000 is not occupied;
- `better-sqlite3` matches the current Node architecture.
