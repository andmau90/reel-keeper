# ReelKeeper architecture

## Purpose

ReelKeeper is a self-hosted library organizer for movies and TV episodes. It:

- scans movie/show folders and their direct season subfolders;
- parses names and queries TMDB for candidates;
- keeps recognition results in a persistent review inbox;
- prepares deterministic move/rename plans;
- writes Kodi NFO and artwork files only after explicit approval;
- records reversible filesystem operations and supports safe undo.

ReelKeeper does not play videos. After stable-file recognition, a best-candidate
score strictly greater than 90% authorizes automatic metadata writes and movie
organization through the same acceptance flow used by the API.

## TV pipeline

The core episode parser recognizes `S01E01` and `1x01`, including season-zero
specials. Parent show folders provide the title for bare episode filenames.
The scanner supports nested media folders with a bounded depth of eight
directories and never follows symbolic links. Every episode has its own inbox row; multi-video
movie folders remain ambiguous rather than being split into guessed movies; the
user resolves them explicitly (keep one video or split into two folders).

Recognition routes episodes to `/search/tv`. TV search and show/season/episode
detail caches are namespaced separately from movie caches and retain Italian /
English fallback. Without a filename year, TV ranking uses title similarity;
equal top scores require review. Multi-episode files and episode zero require
review rather than being treated as movies.

`refreshEpisode` uses the pure episode placement planner plus the existing
executor to create shared directories, move one episode and sidecars, and write
metadata in a single rollback-capable batch. It writes Kodi `tvshow.nfo`,
`episodedetails` NFOs, season metadata, show/season posters, fanart and episode
thumbnails where available. Existing shared NFOs/artwork are retained, and
episode field locks and unknown XML survive refresh/edit. Series are grouped
with numerically ordered seasons/episodes in the API and Library UI.

`movie_metadata_state` is retained as a legacy table name, but migration 007 adds
`media_type` to distinguish movie IDs from TV show IDs. Metadata undo snapshots
also retain this type. Episode NFO `uniqueid` values identify the TMDB episode;
the acceptance state and `tvshowid` identify its show. Old episode-shaped inbox
rows are invalidated on scan when their persisted recognition type is `movie`.

The event bus serializes scans and acceptance/edit/undo filesystem changes so
manual actions cannot race the watcher into creating duplicate episode rows.
Undo refuses to remove shared show/season files when newer accepted episodes
still depend on them; undo dependent episodes first. Every acceptance failure
is explicit, and automatic failures remain in the Inbox without polling retries.

## Workspace layout

```text
reel-keeper/
├── apps/
│   ├── server/                 Fastify API, SQLite, watcher, TMDB, filesystem
│   └── web/                    React/Vite user interface
├── packages/
│   ├── core/                   Pure filename and move-planning logic
│   └── shared/                 Zod schemas and API types
├── deploy/synology/            DSM service, runtime and backup helpers
├── docs/                       Technical documentation
└── pnpm-workspace.yaml         pnpm workspace package selection
```

The dependency direction is mostly:

```text
apps/web -> packages/shared
apps/server -> packages/shared
apps/server -> packages/core
packages/core -> packages/shared
```

The core package is kept pure: it receives values and returns plans, without
filesystem access or network requests. The server package owns I/O, persistence,
TMDB access, and process lifecycle.

## Web UI composition

`apps/web/src/App/App.tsx` owns workspace data, browser navigation, live inbox
events, and candidate actions. Route-level pages compose focused components:

`App/useInboxEvents.ts` encapsulates the reusable live inbox subscription,
schema validation, connection state, activity, and cleanup. Typed callbacks
deliver snapshots, item updates, and errors to `App`; candidate actions and
route decisions remain in the component. The hook stays colocated with its
sole current consumer.

- `components/AppSidebar/AppSidebar.tsx` and
  `components/ActivityHeader/ActivityHeader.tsx` render app chrome.
- Shared state, heading, and error components each have their own file.
- `components/library` renders movie cards, series cards, and expandable seasons.
- `components/detail` renders candidate cards and source information.
- `components/history` renders reversible operation batches.
- `components/metadata` contains the editor, fields, locks, and input control.
  `MetadataEditor/metadata-form.ts` handles pure form conversion and edit generation.

Each component has its own `<ComponentName>/<ComponentName>.tsx` folder and
exports one named arrow-function component. Components that accept props declare
a named props interface in the same file. Private styles, helpers, hooks, and
types stay in the owning component's folder. Tests for any file in a folder live
in its direct `__tests__` child.

Shared utilities and hooks belong in `utils` and `hooks` at their consumers'
nearest common ancestor. Cross-app API and formatting helpers currently live in
`src/utils`; shared metadata form types live in `components/metadata/types.ts`.
`App/routes.ts` is private to the app component. `App/App.css` owns application
layout and shared feature structure; feature-specific styles are colocated with
their components. Empty test or hook folders are not tracked. The entrypoint
and test files are not component modules.

`src/design-system` owns semantic visual tokens, global foundations, and shared
Button, Badge, Surface, Alert, Spinner, and form-control primitives. Features
compose these controls rather than duplicating their visual behavior.
`main.tsx` loads the foundations and wraps App in ThemeProvider. Theme state and
its shared hook live under `design-system/theme`; ThemeSwitcher on the Settings
page (`/settings`, Impostazioni in navigation) selects system, light, or dark appearance. The preference persists in
localStorage and synchronizes across tabs. See `docs/DESIGN-SYSTEM.md` for APIs,
field accessibility, style ownership, and theme behavior.

The web-specific coding rules are recorded in
`.github/instructions/web.instructions.md`; repository-wide guidance is in
`.github/copilot-instructions.md`.

## Runtime composition

`apps/server/src/supervisor.ts` is the production and development launcher.
It forks `server.ts`, forwards orderly shutdown, and relaunches only after an
explicit restart (exit code 75). A new worker receives a fresh instance UUID,
allowing the Settings page to confirm a genuine restart rather than an old
health response. Development mode watches compiled server/shared/core files.

`apps/server/src/server.ts` builds the server dependency graph:

1. load and validate environment configuration and persisted runtime overrides;
2. require `TMDB_ACCESS_TOKEN`;
3. open the SQLite database and verify its library-root ownership;
4. create the TMDB client and SQLite search cache;
5. create the operation executor, metadata writer, and library watcher;
6. create the Fastify application;
7. start the listener and library watcher;
8. close the watcher and database on `SIGINT` or `SIGTERM`.

The default listener is `127.0.0.1:3000`. A non-loopback host is rejected at
startup unless `REELKEEPER_ALLOW_REMOTE=true` and `REELKEEPER_ACCESS_PASSWORD`
(HTTP Basic, 8+ characters) are set; without a password there is no
authentication layer. The SPK launcher enforces the same password on its
public port 3001 when `REELKEEPER_ACCESS_PASSWORD` is configured.

`src/settings.ts` owns restart-only server preferences. The settings API exposes
active and saved values without exposing TMDB credentials. Overrides are written
atomically to `REELKEEPER_DATA_DIR/runtime-settings.json` and loaded before
constructing the watcher, TMDB client, executor, or metadata writer. Settings do
not mutate live dependencies. The restart API acknowledges before closing
requests and SSE streams and draining watcher work. The Settings page composes the browser-local theme
selector and its private ServerSettingsForm.

The SQLite `settings` table stores a library-root binding so relative paths and
undo history cannot silently apply to a different root. A root switch requires
an empty library database, checked both at save time and again at startup.
Deployment backups include the optional overrides file, which may contain a
token and therefore requires the same protection as other credentials.

## Separate TV library root

`TV_LIBRARY_ROOT` (or `tvLibraryRoot` in the saved settings) adds a second,
independently organized library. When it is empty or equal to
`MOVIE_LIBRARY_ROOT`, the single library behaves exactly as before. When it is
different, `server.ts` builds a complete pipeline for each root (database,
operation executor, metadata writer and watcher). The movie library keeps
`REELKEEPER_DATA_DIR/reelkeeper.sqlite`; the TV library uses
`REELKEEPER_DATA_DIR/tv`, with its own operation backups and root binding, so
all filesystem safety, field locks and undo rules apply to each root
unchanged. `multi-library.ts` fronts both Fastify apps with the existing API:
inbox, library, history and event streams are merged; item and batch requests
go to the owning library by id; path-based delete requests go to the library
where the path exists and are refused with `409` if it exists in both. Media is
organized inside the root where it is found; ReelKeeper never moves files
between the two roots.

## Library scan model

`scanLibrary()` scans recursively to a maximum depth of eight directories:

- system directory names are pruned at every depth, before reading their
  contents; the defaults are `@eaDir` and `#recycle`, and the reserved
  `.reelkeeper-trash` is always excluded;
- supported video extensions include MKV, MP4, AVI, MOV, WMV, M4V, MPG, MPEG,
  TS, M2TS, WEBM, FLV, OGV, and 3GP;
- symlinks are not followed;
- a root loose video becomes a `loose_file` entry;
- a folder containing one or more direct video files becomes an
  `existing_folder` entry;
- folders with no recognized videos are ignored;
- folders with multiple videos remain valid scan entries but require manual
  review instead of automatic recognition.

Linked companions are selected by filename stem, including TinyMediaManager
poster, fanart, thumb, and clearlogo names. Folder artwork is also recognized
when named `poster` or `fanart` with JPEG, PNG, or WEBP extensions.

## Recognition and inbox flow

The library watcher polls on an interval and processes at most one recognition
item at a time.

A single movie video in its own folder is treated by the watcher as already
organized only when the folder is named `Title (year)`, the video name starts
with that folder name, and the video has an NFO sidecar. The watcher then
records its `organized` state without sending it through TMDB recognition or
showing it in the Inbox. Any other single-video folder (for example a release
folder such as `Movie.2010.1080p-GRP/`) goes through normal recognition and
placement. An organized movie remains visible in the Library with a “Già
organizzato” indicator. Manual matching can still be started from
its detail page; this state is distinct from an accepted TMDB match.
Movie cards also flag missing NFO, poster, and fanart files. Artwork is
recognized by the folder-level names (`poster`/`fanart`) or video-stem names
(`movie-poster`/`movie-fanart`) with JPEG, PNG, or WEBP extensions.

```text
scanner observation
  -> persisted inbox item
  -> observing
  -> stable for N poll intervals
  -> queued
  -> processing
  -> candidates_found | needs_review | error
```

The file signature is a JSON snapshot of supported video size and mtime values.
It is used to avoid recognizing files while they are still changing. A changed
signature resets the item to `observing` and clears old candidates.

Default timing is:

- poll every 5 seconds;
- wait for 15 seconds of stability;
- translate stability seconds and poll seconds into an integer stable-poll
  count.

If a file disappears during recognition or changes signature, the queue does not
publish stale recognition results. Interrupted `processing` rows are changed
back to `queued` when the watcher starts.

TMDB recognition:

1. parse a movie name and optional year;
2. search TMDB;
3. score and rank candidates;
4. store candidates and a review reason;
5. automatically accept the best candidate only when its score is greater than
   90%; leave other results for manual review.

Automatic acceptance runs serially after recognition and also checks previously
recognized pending items. Already accepted, missing, ambiguous, or failed items
are excluded. Acceptance errors are persisted in the Inbox and logged; polling
does not repeatedly retry failed writes. Scores exactly equal to 90% remain
manual. The scanner waits for automatic acceptance before observing moved paths.

Missing or ambiguous years, no candidates, unparseable names, multiple
videos, and ties for the top score above 90% (`ambiguous_match`) are explicit
manual-review outcomes.

### Scoring

`score = clamp(round(titleScore × 0.8 + yearAdjustment), 0, 100)`, where
`titleScore` (0–100) mixes token Dice overlap (70%) and Levenshtein similarity
(30%) of the normalized title, taking the better of title and original title,
and `yearAdjustment` is +20 for an exact year, −20 for a conflicting year
(there is no ±1 tolerance) and 0 when either year is unknown. Consequences:

- without a known year on both sides the score cannot exceed 80, so automatic
  acceptance requires an exact year and a `titleScore` of about 88 or more;
- movies without a filename year always require review;
- TV episodes without a filename year rank by `titleScore` alone, and ties for
  the best score require review.

### Scan safeguards

Sample and trailer clips (`*.sample.*`, `*-trailer.*`) and directories named
`sample`/`samples` are never library items. Files still being downloaded are
not recognized because their partial extensions (`.part`, `.!qB`,
`.crdownload`) are not video extensions, and videos must remain unchanged
(size and mtime) for the stability window. If a scan finds no videos while
items exist, the watcher keeps them, reports a "check that the library is
mounted" error, and marks items missing only after three consecutive empty
scans.

## Placement planning

The core planner normalizes and validates the selected movie title and year, then
produces a plan such as:

- loose file: create one target folder, move the video, and move linked
  companions;
- existing folder: rename the folder and single video, and rename linked
  sidecars as needed;
- already matching layout: return `no_op`;
- unsafe or ambiguous layout: return `review` with a reason.

Companion and destination collision checks prevent a dry-run plan from silently
overwriting existing paths. Case-only renames are handled by the executor using
a temporary intermediate name.

Accepted TMDB matches can apply the placement plan automatically after NFO,
poster, and fanart writes. Loose files are moved into a dedicated folder; direct
folders are renamed only for a safe single-video layout. All movements remain
approval-gated and reversible through operation history.
Movie folders use `Title (year)`; video names use that stem plus an explicit
resolution and audio label if present in the original filename. No video
probing or codec inference is performed. NFO, poster, fanart and other
filename-linked companions follow the resulting video stem.

## Metadata and NFO model

Manual metadata editing uses the selected inbox TMDB candidate. It reads existing
Kodi NFO XML, merges selected TMDB values, and retains unknown XML elements.

Supported editable fields are:

- title;
- original title;
- year;
- release date;
- plot;
- tagline;
- runtime;
- genres;
- studios;
- directors;
- actors;
- rating.

Manually edited fields can be persisted as locks in
`movie_metadata_state.locked_fields`. Future TMDB refreshes preserve those locked
fields.

Poster and fanart behavior:

- existing artwork is preserved by default;
- missing poster and fanart are downloaded as `<video-stem>-poster.jpg` and
  `<video-stem>-fanart.jpg`;
- replacing artwork requires explicit replacement approval and replaces an
  existing JPEG in place; non-JPEG replacement is rejected.

Existing movie thumb and clearlogo files are preserved as linked companions;
movie thumb and clearlogo generation is not implemented. TV naming remains
separate because no TV directory layout was supplied for comparison.

## Filesystem operation and undo model

Before applying an operation batch, the executor:

- requires explicit approval;
- validates every relative path;
- verifies that paths stay below the library root;
- rejects symlinks;
- records every operation in SQLite before changing the library;
- writes NFO/artwork using temporary files and atomic rename.

Existing files are backed up below `REELKEEPER_DATA_DIR/backups/<batch>/<operation>.bak`.
The backup stores the original bytes and SHA-256 hash.

Each completed operation has an output hash. Undo:

- requires an explicit approval request;
- processes completed operations in reverse order;
- refuses to undo if a destination changed after it was written;
- refuses to overwrite an occupied original path;
- verifies backup existence and backup hash;
- stops safely if it encounters a conflict or damaged backup;
- records `partial_undo` when only part of a batch could be reversed.

Removing a movie, episode video, or associated file requires explicit approval.
Whole-movie removal additionally requires the server environment variable
`REELKEEPER_ENABLE_MOVIE_DELETION=true`; it is disabled by default. Replacing
an existing movie on acceptance is not gated by this variable.
Individual files and complete movie folders are moved into `.reelkeeper-trash`
inside the library as reversible history operations. The scanner hides this
reserved directory, and undo restores content only if the original path is
still available.

An execution failure automatically reverses completed operations in reverse
order. The batch is marked `failed` or `partial_failure` according to whether
rollback completed.

## SQLite model

The database is `REELKEEPER_DATA_DIR/reelkeeper.sqlite`. SQLite runs with WAL
journal mode and foreign keys enabled.

Numbered migrations are in `apps/server/migrations`. Migration application is
tracked in `schema_migrations`.

Important tables:

| Table                  | Role                                               |
| ---------------------- | -------------------------------------------------- |
| `inbox_items`          | persistent watcher/recognition queue               |
| `movie_metadata_state` | TMDB selection and field locks                     |
| `operation_batches`    | reversible operation batch state                   |
| `operations`           | individual steps, status, output and backup hashes |
| `tmdb_cache`           | cached TMDB search responses                       |
| `settings`             | library-root binding and persisted settings        |
| `schema_migrations`    | applied migration versions                         |

Legacy tables `movies` and `candidates` are created by migration 001 but are
unused; current recognition state is stored in `inbox_items`.
`movie_metadata_state` keeps its legacy name although, since migration 007, it
also stores TV show/episode state through `media_type`. Renaming either would
need a data migration with no functional benefit, so the names are retained.

## Frontend state

The React application has these routes:

- `/inbox`: pending review and recognition results;
- `/library`: recursive library view of movies and series;
- `/history`: latest operation batches and undo controls;
- `/settings`: browser appearance and restart-only server preferences;
- `/inbox/:id` or `/library/:id`: item detail view.

It initially loads `/api/inbox` and `/api/library`, and maintains live updates
through `/api/events`. Shared Zod schemas validate API responses before they
are used.

## Security boundaries

- keep `REELKEEPER_DATA_DIR` outside `MOVIE_LIBRARY_ROOT`;
- keep API binding on loopback;
- never expose the API directly to an untrusted network;
- store `TMDB_ACCESS_TOKEN` outside source control;
- treat library paths and operation paths as untrusted input;
- never follow symlinks when scanning or writing;
- require explicit approval before metadata or filesystem writes;
- do not expose raw filesystem paths outside the library-relative model.
