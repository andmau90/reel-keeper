# ReelKeeper

ReelKeeper is a self-hosted movie and TV library organizer. It identifies videos,
matches metadata, and manages Kodi-compatible metadata files. It does not play
videos.

## How it works

```mermaid
flowchart LR
  F[Video files in the<br/>movie / TV folders] --> W[Watcher<br/>scan + wait until stable]
  W --> R[Recognition<br/>parse name, search TMDB, score]
  R -->|score above 90%| A[Accept automatically]
  R -->|otherwise| I[Inbox<br/>manual review]
  I -->|you pick a candidate| A
  A --> O[Organize<br/>folder, NFO, artwork]
  O --> H[(History)]
  H -->|Undo| F
```

1. The **watcher** scans the library roots and waits until a file stops changing.
2. **Recognition** parses the filename, queries TMDB and ranks candidates.
3. A match **strictly above 90%** is applied automatically; anything else (including
   exactly 90%) waits in the Inbox for you.
4. Applying a match creates Kodi NFO/artwork files and moves the video into
   `Title (year)/` (movies) or `Show/Season NN/` (episodes). Every write is backed
   up and recorded, so **Undo** restores the previous state and never overwrites
   files you edited afterwards.

See [Architecture](docs/ARCHITECTURE.md#system-overview) for the full diagrams.

## Documentation

- [Architecture](docs/ARCHITECTURE.md): system diagrams, workspace structure, runtime
  flows, DSM package design, storage model, and filesystem safety boundaries.
- [Design system](docs/DESIGN-SYSTEM.md): shared UI components, visual tokens,
  adaptive themes, accessibility, and styling conventions.
- [HTTP API](docs/API.md): endpoints, payloads, SSE events, and status codes.
- [Development and operations](docs/DEVELOPMENT.md): local setup, test commands,
  troubleshooting, data layout, backups, and deployment notes.
- [Known issues and resolution log](docs/CRITICITA.md): architectural and
  logic issues with their resolution status.

## Requirements

- Node.js 22.13.1 or later
- pnpm 12.21.0

The initial deployment target is Synology DS218play with DSM 7.2 or later.

## Workspace

- `packages/shared`: shared API schemas and types
- `packages/core`: pure domain logic
- `apps/server`: API and filesystem services
- `apps/web`: React application

## Development

```sh
pnpm install
pnpm test
pnpm lint
pnpm format:check
pnpm plan:dry-run
```

The test command type-checks and builds the workspace before running Vitest.
Web tests are kept in a `__tests__` child of the source file's folder; other
package tests are kept beside their source files.
Start the API with automatic compilation and restart using `pnpm dev:server`.
This also rebuilds changes in the shared and core packages.
Start the web development server with
`pnpm --filter @reelkeeper/web exec vite`; it proxies `/api` requests to
`http://127.0.0.1:3000` by default. Set `REELKEEPER_API_TARGET` to use a
different local API address.
The dry-run command reads `apps/server/examples/loose-file.json` and prints a
placement plan without changing files. Plans require manual approval or the
server's above-90% automatic acceptance policy; conflicts and ambiguous layouts
produce a review result.

For local development, copy `.env.example` to `.env` in the workspace root and
set `TMDB_ACCESS_TOKEN`, `REELKEEPER_DATA_DIR`, and `MOVIE_LIBRARY_ROOT` to
your local values. Optionally set `TV_LIBRARY_ROOT` to keep TV series in a separate
folder (see below). The server and recognizer load this file automatically;
existing environment variables take precedence. `.env` is ignored by Git:
never commit or share a real token. The recognizer can be run with:

```sh
pnpm --filter @reelkeeper/server build
pnpm --filter @reelkeeper/server recognize -- "Amber Coast 2004.mkv"
pnpm --filter @reelkeeper/server start
```

The recognizer returns ranked candidates for manual review and does not apply
filesystem operations.

Metadata refreshes use TMDB movie details and credits to merge Kodi-compatible
NFO files while retaining unknown XML and locked fields. Existing `poster.jpg`
and `fanart.jpg` are preserved by default. Every NFO or image write is
approval-gated, backed up outside the library, and checked before undo so later
user edits are not overwritten.

The watcher polls the library and persists inbox items in SQLite. By default it
checks every 5 seconds and requires 3 consecutive unchanged size/mtime samples
(about 15 seconds) before running TMDB recognition. These timings can be changed
with `WATCHER_POLL_INTERVAL_SECONDS` and `WATCHER_STABILITY_SECONDS`. Recognition
automatically accepts the highest-ranked candidate when its score is strictly
greater than 90%, creating NFO/artwork and organizing the movie into its folder.
Existing pending recognized items are also checked. Scores of 90% or lower and
folders with multiple videos remain for manual review. Conflicts or write
failures are shown in the Inbox and are not retried on every poll.
The persisted recognition queue
processes one video at a time and recovers interrupted work after restart.
When the user accepts a candidate, ReelKeeper can also create the final
movie folder and move or rename the video and linked metadata/artwork files.

## TV series

By default movies and series share `MOVIE_LIBRARY_ROOT`. Set `TV_LIBRARY_ROOT` (or
the second folder field in Settings or the DSM panel) to give series their own
root. Each root then has its own database (the TV one lives in
`REELKEEPER_DATA_DIR/tv`), watcher and undo history, and the API merges both
into the same Inbox, Library and History views. Files are never moved between
the two roots.
Episodes named `Quiet.Signal.S01E02.mkv` or `Quiet Signal - 1x02.mp4` use
TMDB TV search, not movie search. A premiere year is optional; when omitted,
the score uses title similarity. Equally ranked series (for example remakes)
require manual selection even above 90%. Files can be loose, inside a show
folder, or inside a show/season folder; bare `S01E02.mkv` filenames require a
named show parent. Specials use season zero (`S00E01`).

Acceptance organizes each episode independently:

```text
Quiet Signal (2020)/
  tvshow.nfo
  poster.jpg
  fanart.jpg
  season01-poster.jpg
  Season 01/
    season.nfo
    poster.jpg
    Quiet Signal (2020) - S01E02.mkv
    Quiet Signal (2020) - S01E02.nfo
    Quiet Signal (2020) - S01E02-thumb.jpg
    Quiet Signal (2020) - S01E02.it.srt
```

Artwork is downloaded when TMDB supplies it; existing shared NFOs and artwork
are preserved. Episode NFOs use Kodi's `<episodedetails>` with episode TMDB ID,
show ID, season/episode numbers, plot, credits and air date. The Library has
separate movie and TV sections, with expandable seasons and episode details.
Episodes support the metadata editor and the same strictly-above-90%
automatic acceptance policy as movies.

Moves, sidecars and metadata for one episode are recorded in a single reversible
batch. Undo newer episodes first when they depend on shared show/season files.
Collisions, ambiguous series and invalid episode numbers remain visible for
review. Multi-episode files such as `S01E01E02` must be split before acceptance;
date-only and absolute anime numbering are not automatically interpreted.

Migration 007 separates movie and episode TMDB identities and automatically
requeues previously movie-classified episode filenames at the next scan.
No video files are deleted by the migration.

## Server and UI

**Impostazioni** includes appearance preferences and server settings for scan
timing, the library directory, and secure TMDB token replacement (the existing
token is never displayed). **Salva e riavvia** applies server changes and waits
for the replacement instance before reloading the page. Library switching
is blocked when the database contains items or history. Data directory, host,
and port are read-only; see [configuration](docs/DEVELOPMENT.md#preferences-saved-from-the-ui)
for override precedence, credential storage, and recovery.

The server listens on `127.0.0.1:3000` by default; a non-loopback
`REELKEEPER_HOST` requires `REELKEEPER_ALLOW_REMOTE=true` and an
`REELKEEPER_ACCESS_PASSWORD` (HTTP Basic). See [HTTP API](docs/API.md) for all
endpoints: health, inbox (list, detail, rematch, override, accept, retry,
metadata), library (movies, series, artwork, deletions), history and undo,
settings and restart, and the `GET /api/events` SSE stream. The web app
provides Inbox, Library, History, Settings, and item-detail views, including
manual candidate rematching. The item detail supports editing Kodi NFO fields
and locking manually curated fields against future metadata refreshes. Each
approved write is backed up and can be reviewed or safely undone from
Cronologia.

## NAS data and filesystem safety

Set `REELKEEPER_DATA_DIR` to a NAS-local directory such as
`/volume1/appdata/reelkeeper`; the SQLite database and operation log must stay
outside the movie-library root. Set `MOVIE_LIBRARY_ROOT` to the library path
when starting the server. Numbered SQL migrations are stored in
`apps/server/migrations`.

The scanner is recursive (up to eight directory levels), ignores symbolic
links, and skips sample clips. The executor accepts
only explicitly approved plans, records operations before applying them, and
undoes completed operations in reverse order. File writes use temporary files
and reversible backups. If undo encounters an occupied path, a modified output,
or a damaged backup, it stops without overwriting user data.

## Synology DSM deployment

For a one-file install, `pnpm spk` builds an experimental DSM 7 package on any
OS; see [`deploy/synology/spk/README.md`](deploy/synology/spk/README.md). The
package adds a native DSM window for status, versions, settings, logs and restart,
while the web interface is served on port 3001 (design in
[Architecture](docs/ARCHITECTURE.md#dsm-package)). The manual steps below remain
available.

The deployment helpers in `deploy/synology` target the DS218play's ARM64
Node.js 22 runtime. Build the server and web app from a clean checkout:

```sh
pnpm install --frozen-lockfile
pnpm --filter @reelkeeper/server build
pnpm --filter @reelkeeper/web build
```

Copy the workspace, including the generated `dist` directories and
`pnpm-lock.yaml`, to the NAS install directory. Do not copy Windows
`node_modules`. On the NAS, install production dependencies so native modules
are selected for its Linux ARM64 runtime:

```sh
cd /volume1/appdata/reelkeeper/app
pnpm install --prod --frozen-lockfile --filter @reelkeeper/server...
```

If `better-sqlite3` cannot load on the NAS, stop deployment and resolve the
native-module/runtime mismatch before starting ReelKeeper; an x64 or Windows
`node_modules` directory is not compatible.

Copy `deploy/synology/reelkeeper.env.example` to
`/volume1/appdata/reelkeeper/reelkeeper.env`, set the real TMDB token, movie
root, install directory, and Node.js executable path, then restrict the file:

```sh
chmod 600 /volume1/appdata/reelkeeper/reelkeeper.env
/bin/sh /volume1/appdata/reelkeeper/app/deploy/synology/runtime-check.sh
/bin/sh /volume1/appdata/reelkeeper/app/deploy/synology/reelkeeper-service.sh start
curl -fsS http://127.0.0.1:3000/api/health
```

`runtime-check.sh` verifies Node.js 22, ARM64, and the native SQLite binding.
Use DSM Task Scheduler to run `reelkeeper-service.sh start` at boot and
`backup.sh` daily. The backup pauses ReelKeeper briefly, archives the SQLite
database and reversible operation backups consistently, and retains 14 days
of local archives under `REELKEEPER_DATA_DIR/deployment-backups`. Keep a copy
on a separate device and periodically verify a restore.

The API has no built-in authentication and must not be exposed directly to the
LAN. Keep its loopback binding. If remote access is needed, host
`apps/web/dist` with Web Station (including SPA fallback to `index.html`) and
configure the Synology reverse proxy to route `/api` to
`http://127.0.0.1:3000` and the UI to the static site. Require HTTPS and an
appropriate access-control profile. A live DSM installation, reverse-proxy
configuration, and ARM64 native-module smoke test have not been performed in
this workspace.
