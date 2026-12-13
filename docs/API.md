# ReelKeeper HTTP API

The API is implemented with Fastify in `apps/server/src/index.ts`.

Default address:

```text
http://127.0.0.1:3000
```

The API uses JSON responses. Request and response shapes are enforced with
Zod schemas from `packages/shared/src/index.ts`.

## Health

### `GET /api/health`

Returns server readiness as a simple health response.

Response `200`:

```json
{
  "status": "ok"
}
```

## Server settings

### `GET /api/settings`

Returns `active` and `saved` values for `libraryRoot`, `tvLibraryRoot` (empty
when series share the movie root), `pollIntervalSeconds`,
`stabilitySeconds`, and the boolean `tmdbTokenConfigured`. Also returns
`restartRequired`, `tokenChangePending`, `canChangeLibrary`,
`canChangeTvLibrary`, and the read-only
`dataDirectory`, `listenHost`, `listenPort`, and `restartAvailable`. Token values are never returned.
Responses use `Cache-Control: no-store`.

### `PUT /api/settings`

Saves a complete set of editable preferences for the next server startup:

```json
{
  "libraryRoot": "/volume1/video",
  "tvLibraryRoot": "/volume1/series",
  "pollIntervalSeconds": 5,
  "stabilitySeconds": 15,
  "approved": true
}
```

An optional `tmdbAccessToken` replaces the saved token. Omit it to preserve the
existing token; empty tokens are rejected. Tokens cannot contain whitespace.
Times must be whole seconds from 1 through 2147483. Unknown fields and requests
without explicit approval are rejected with `400`.

The root must be an existing absolute directory, not a symlink, and must not
overlap the application data directory. Changing it is allowed only with an empty
library database (no inbox, metadata, movie, or operation/history records).
`tvLibraryRoot` is optional: an empty value or one equal to `libraryRoot` keeps
movies and series in the single library. A separate TV root follows the same
rules, must not contain or be contained by the movie root, and is bound to its
own database under `REELKEEPER_DATA_DIR/tv`.
Conflicts return `409`; inaccessible paths return `400`; persistence failures
return `500`. Unconfigured settings endpoints return `503`.

A successful update returns the same redacted shape as GET. It does not restart
the server, move files, reset the database, or change the running watcher.
Stability time is rounded up to a whole number of scan intervals.

These are administrative endpoints, not browser-local preferences. By default
there is no authentication and the server accepts only loopback hosts. When
`REELKEEPER_ACCESS_PASSWORD` is set, every endpoint except `GET /api/health`
requires HTTP Basic authentication (any user name, that password) and returns
`401` with `WWW-Authenticate` otherwise. A non-loopback `REELKEEPER_HOST`
additionally requires `REELKEEPER_ALLOW_REMOTE=true` and a password. Basic
authentication over plain HTTP is not encrypted: use HTTPS at a reverse proxy
for untrusted networks. Do not log request bodies containing tokens.

### `GET /api/server/instance`

Returns `{ "instanceId": "<uuid>" }` with `Cache-Control: no-store`. The ID is
created for each server instance and changes only when a replacement starts.

### `POST /api/server/restart`

Requires `{ "approved": true }`. Returns `202` with the current `instanceId`
before initiating graceful shutdown. Existing requests and watcher work finish;
SSE streams are closed to allow shutdown. The supervisor starts a replacement
only after successful shutdown with the restart exit code (75).

Returns `400` without approval, `409` if restart was already requested, or `503`
when the server was started without the supervisor. Settings are saved through
PUT first; restart never saves the browser's unsent form data.

The UI polls for a different instance ID and confirms that saved settings are
active before reloading. Waiting is capped at 90 seconds; failures and timeouts
remain visible and must not be interpreted as successful restart.

## Inbox

### `GET /api/inbox`

Returns persisted recognition inbox items.

Response `200`:

```json
{
  "items": [
    {
      "id": "uuid",
      "sourcePath": "Movie (2024)",
      "videoPath": "Movie (2024)/Movie (2024).mkv",
      "status": "candidates_found",
      "parsedTitle": "Movie",
      "parsedYear": 2024,
      "candidates": [],
      "reviewReason": null,
      "errorMessage": null,
      "createdAt": "2026-01-01T12:00:00.000Z",
      "updatedAt": "2026-01-01T12:00:15.000Z",
      "lastSeenAt": "2026-01-01T12:00:15.000Z"
    }
  ]
}
```

`sourcePath` is a relative video path, or a folder path for ambiguous movie
layouts. `videoPath` is `null` for multi-video movie folders. TV episodes are
tracked individually, including multiple episodes in the same folder.
`mediaType` is `movie` or `episode`; `season` and `episode` are nullable numbers
(zero seasons denote specials). Episode zero is flagged for review.

Inbox statuses:

| Status             | Meaning                                       |
| ------------------ | --------------------------------------------- |
| `observing`        | file or folder is being checked for stability |
| `queued`           | stable and waiting for recognition            |
| `processing`       | recognition worker is running                 |
| `candidates_found` | one or more ranked candidates are available   |
| `needs_review`     | filename or layout needs manual review        |
| `error`            | recognition failed; see `errorMessage`        |
| `missing`          | source disappeared from the latest scan       |

`accepted` means an identity of the correct media type is persisted for this
video. `acceptedTmdbId` is the movie ID or TV show ID, independent of the current
candidate list. TMDB movie and TV IDs are separate namespaces.

### `GET /api/inbox/:id`

Returns one inbox item.

Responses:

- `200`: item found;
- `404`: unknown item;
- `503`: inbox database not configured.

### `POST /api/inbox/:id/rematch`

Repeats recognition and replaces the item's candidate list. This endpoint does
not move or rename the video.

The item must have one available video and may be in
`candidates_found`, `needs_review`, or `error` state.

Responses:

- `200`: updated item;
- `404`: item not found;
- `409`: item unavailable, missing, state not ready, or file changed;
- `503`: rematch dependencies not configured.

### `POST /api/inbox/retry`

Requeues every `error` item that has a video and returns
`{ "retried": <count> }`. `503` when the database is not configured.

### `POST /api/inbox/:id/override`

Manual match: body `{ "tmdbId": <positive integer>, "title": "<text>" }`. The
choice is remembered per source (the show folder for episodes) and replaces the
item's candidates with that single entry at score 100, so the normal
acceptance policy then applies. Returns the updated item, `400` for an invalid
body, `404` for an unknown item, `503` when not configured.

When the top two movie candidates tie above 90%, recognition reports
`reviewReason: "ambiguous_match"` and automatic acceptance is skipped.

### `POST /api/inbox/:id/accept`

The watcher invokes the same acceptance flow automatically for the best
candidate with a score strictly greater than 90%, including metadata, artwork,
and organization. Exactly 90% still requires manual acceptance. Failures are
visible through the item's `errorMessage`.

Accepts one candidate and creates/refreshes the Kodi NFO plus missing poster and
fanart files. Existing artwork is preserved unless `replaceArtwork` is true.
The request requires explicit approval.

```json
{
  "tmdbId": 123,
  "replaceArtwork": false,
  "organize": true,
  "replaceExisting": false,
  "approved": true
}
```

Response `200`:

```json
{
  "batchId": "uuid",
  "current": {},
  "moveBatchId": "uuid-or-null",
  "moveStatus": "moved"
}
```

When `organize` is true, a successful acceptance also creates a dedicated
movie folder and moves or renames the video, NFO, and linked sidecars/artwork.
`moveStatus` is `no_op` when the layout is already correct. When no operation
executor is configured, `moveStatus` is `review` and the move is not performed.

When movie organization is available, placement is checked before metadata is
written. A conflicting or ambiguous destination returns HTTP `409` without
changing files; clients must display the error rather than treat it as success.
For a destination collision, the error response additionally contains
`"code": "destination_exists"`. The interface compares the two copies
(`GET /api/inbox/{id}/replacement`) and lets the user either keep the original
(moving the incoming video and its linked files to reversible trash) or replace
the existing copy, for movies and TV episodes alike; replacement does not depend
on `REELKEEPER_ENABLE_MOVIE_DELETION`.

#### Resolving a folder with two videos

An inbox item with `reviewReason: "multiple_videos"` and `videoPath: null` is a
movie folder holding several videos. For a folder with exactly two non-episode
videos, `GET /api/inbox/{id}/videos` returns `{ folderPath, left, right }`
(same side shape as the replacement comparison; `linkedFiles` are the files
each video owns, folder-level artwork excluded). `POST
/api/inbox/{id}/videos/resolve` with `{ "action": "keep_left" | "keep_right" |
"split", "approved": true }` performs one reversible batch:

- `keep_left` / `keep_right`: moves the other video and its linked files to
  `.reelkeeper-trash`.
- `split`: moves the right video and its linked files into a new sibling folder
  named after the video (a ` (2)`, ` (3)`… suffix avoids collisions).

Both return `409` when the folder no longer holds exactly two videos and `400`
without approval. The watcher then picks up the resulting single-video folders
as ordinary inbox items, so recognition and acceptance rename folders as usual.

#### Replacing an existing movie or episode

Sending `"replaceExisting": true` with `approved: true` moves what occupies the
destination to `.reelkeeper-trash` as its own reversible batch and then places
the new copy. For a movie it is the whole destination folder, and `409` is
returned when the destination is not a plain folder, contains the item itself,
or holds TV episodes. For a TV episode it is the destination video (whatever its
extension) and its linked files (`.nfo`, subtitles, `-thumb`, `-poster`,
`-fanart`, `-clearlogo`), never the rest of the season; `409` is returned when
the video coincides with the destination. Replacement does not require
`REELKEEPER_ENABLE_MOVIE_DELETION`. If any later
step fails, the trashed files are restored automatically. The replaced item's
inbox rows and saved metadata state follow it into the trash path, so undoing
later requires reverting the new copy's batches first and then the trash batch
(the scanner re-adds the restored item).

#### `GET /api/inbox/{id}/replacement?tmdbId={id}`

Read-only comparison of the copy occupying the destination of the chosen
candidate (`existing`) and the incoming copy (`incoming`). Each side contains
`videoPath`, `title`, `year`, `plot`, `posterUrl`, `linkedFiles` (the files that
would be trashed if that side loses) and `file`, the technical details described
below. `existing` data comes from the library (NFO and poster); `incoming` data
comes from the TMDB candidate. Returns `409` when the destination is not
occupied by another copy and `400`/`404` for invalid requests.

For TV episodes, the candidate ID identifies a **show**, not an episode.
TMDB show, season, and episode details are fetched before files change.
Acceptance creates/reuses `Show (Year)/Season NN`, moves only the selected
episode and linked sidecars, and writes episode/show/season NFOs and artwork.
All these operations share `batchId`; `moveBatchId` is `null` and undoing
`batchId` reverses the complete episode acceptance. Existing shared show and
season metadata is retained. With `organize: false`, only the episode NFO and
thumbnail are refreshed in place. Multi-episode files cannot be accepted.

The candidate and video availability rules are the same as the manual metadata
endpoint.

Candidate objects now also include `overview`, `posterPath`, and
`backdropPath` when TMDB supplies them.

## Library

### `GET /api/library`

Returns movie folders, loose movie videos and grouped TV series. Nested
scan includes direct show/season subfolders without following symlinks.

Response shape:

```json
{
  "movieDeletionEnabled": false,
  "folders": [
    {
      "folderPath": "Movie (2024)",
      "videoPaths": ["Movie (2024)/Movie (2024).mkv"],
      "companions": ["Movie (2024)/poster.jpg"],
      "inboxItemId": "uuid",
      "posterUrl": "/api/library/artwork?folderPath=Movie%20%282024%29&name=poster.jpg",
      "title": "Movie",
      "plot": "Localized plot"
    }
  ],
  "looseFiles": [
    {
      "videoPath": "Loose.Movie.2024.mkv",
      "companions": ["Loose.Movie.2024.nfo"],
      "inboxItemId": "uuid",
      "posterUrl": "/api/library/artwork?folderPath=.&name=Loose.Movie.2024-poster.jpg",
      "title": "Loose Movie",
      "plot": "Localized plot"
    }
  ],
  "series": [
    {
      "key": "quiet signal:2020",
      "title": "Quiet Signal",
      "year": 2020,
      "posterUrl": null,
      "seasons": [
        {
          "season": 1,
          "episodes": [
            {
              "episode": 2,
              "videoPath": "Quiet Signal (2020)/Season 01/Quiet Signal (2020) - S01E02.mkv",
              "inboxItemId": "uuid",
              "accepted": true,
              "title": "Episode title"
            }
          ]
        }
      ]
    }
  ]
}
```

`posterUrl`, `title`, and `plot` come from local poster and NFO files. They are
null or absent when the associated file or metadata is unavailable.
`movieDeletionEnabled` reflects the server's
`REELKEEPER_ENABLE_MOVIE_DELETION` environment setting.

### `GET /api/library/video-info?videoPath=...`

Read-only technical details of one library video (`videoPath` is relative to
the library root; unsafe paths return `400`, missing files `404`). The response
contains `path`, `fileName`, `sizeBytes`, `modifiedAt`, `container`,
`durationSeconds`, `bitrateKbps` (average, from size and duration),
`video` (`codec`, `width`, `height`, `frameRate`), `audioTracks` (`codec`,
`channels`, `sampleRate`, `language`) and `subtitleTracks` (`codec`,
`language`). Fields the container does not expose are `null`.

Details are parsed from the file headers without external tools for MP4/MOV and
Matroska/WebM. `analysis` tells how much could be read: `complete`,
`unsupported_container` (other formats: only size, modification time and
extension are reported) or `unreadable` (a supported container with damaged or
oversized metadata). Library list responses do not include these details.

### `POST /api/library/movie/delete`

Moves a movie folder, or a loose video and its linked files, to reversible
trash. Requires `{ "videoPath": "...", "approved": true }` and
`REELKEEPER_ENABLE_MOVIE_DELETION=true`; otherwise the server returns `403`.
Individual file removal through `/api/library/companions/delete` is independent
of this setting and also requires explicit approval.

### `POST /api/library/companions/delete`

Moves selected associated files of one video to reversible trash. Requires a
video path, the list of associated file paths, and `approved: true`; otherwise
returns `400`. Returns `503` when reversible removal is not configured.

### `GET /api/library/artwork`

Returns folder `poster.jpg`/`fanart.jpg` or loose-video stem artwork through a safe loopback route.
It accepts `folderPath` and `name` query parameters. It returns `404` for
unknown, unsafe, or non-regular paths and `503` when the library is not
configured.

Symbolic links are not returned as followed library entries.

## Metadata

### `GET /api/inbox/:id/metadata`

Reads the existing Kodi NFO and persisted field locks for a single-video item.

Response `200`:

```json
{
  "tmdbId": 123,
  "lockedFields": ["title", "plot"],
  "metadata": {
    "title": "Movie",
    "originalTitle": "Original Movie",
    "year": 2024,
    "releaseDate": "2024-05-01",
    "plot": "Plot",
    "tagline": "Tagline",
    "runtime": 120,
    "genres": ["Drama"],
    "studios": ["Studio"],
    "directors": ["Director"],
    "actors": [
      {
        "name": "Actor",
        "character": "Character"
      }
    ]
  }
}
```

### `PUT /api/inbox/:id/metadata`

Applies explicit metadata edits and persists selected field locks.

Request:

```json
{
  "tmdbId": 123,
  "metadata": {
    "title": "Corrected title",
    "plot": "Corrected plot"
  },
  "lockedFields": ["title", "plot"],
  "approved": true
}
```

Rules:

- `approved` must be exactly `true`;
- `tmdbId` must be one of the item's stored candidates;
- the item must point to one single movie video;
- unknown fields are rejected;
- edited fields are applied to the NFO;
- field locks are persisted separately.

Response `200`:

```json
{
  "batchId": "uuid",
  "current": {}
}
```

Common errors:

- `400`: invalid body or TMDB candidate;
- `404`: item not found;
- `409`: item has no single video;
- `503`: metadata writer not configured.

## History

### `GET /api/history`

Returns the latest 100 operation batches, newest first.

```json
{
  "batches": [
    {
      "id": "uuid",
      "status": "completed",
      "createdAt": "2026-01-01T12:00:00.000Z",
      "completedAt": "2026-01-01T12:00:01.000Z",
      "undoneAt": null,
      "errorMessage": null,
      "operations": [
        {
          "type": "write_nfo",
          "sourcePath": null,
          "destinationPath": "Movie (2024)/Movie (2024).nfo",
          "status": "completed"
        }
      ]
    }
  ]
}
```

Batch statuses:

| Status            | Meaning                                    |
| ----------------- | ------------------------------------------ |
| `pending`         | recorded but application has not completed |
| `completed`       | all operations completed                   |
| `failed`          | batch failed and normal rollback completed |
| `partial_failure` | batch failed and rollback had errors       |
| `undoing`         | undo is in progress                        |
| `partial_undo`    | one or more operations could not be undone |
| `undone`          | every completed operation was undone       |

### `POST /api/history/:id/undo`

Requires explicit approval:

```json
{
  "approved": true
}
```

Response `200`:

```json
{
  "batchId": "uuid",
  "status": "undone"
}
```

Only `completed` and `partial_undo` batches can be undone. The endpoint returns
`404` for an unknown batch and `409` for an undo-ineligible state.

## Server-sent events

### `GET /api/events`

Opens a persistent SSE connection with `text/event-stream`.

Initial event:

```text
event: inbox.snapshot
data: {"items":[...]}
```

Live update event:

```text
event: inbox.updated
data: {...one inbox item...}
```

An activity snapshot is sent on connection (including reconnections), and after
every activity change:

```text
event: activity.updated
data: {"operations":[{"id":"<uuid>","phase":"saving","path":"Movie.2004.mkv"}]}
```

Phases are `analyzing` (recognition or rematching), `saving` (metadata and
artwork), and `organizing` (movie or episode folder placement). Paths are relative to the
library root. An empty `operations` array means idle. Concurrent operations are
tracked independently and removed on completion or failure. Activity is
transient, not persisted history. The header displays the current phase and
file, plus the number of other active operations.

A comment heartbeat is emitted every 15 seconds:

```text
: heartbeat
```

The browser sets connection state from EventSource open/error callbacks and
replaces or inserts inbox items received in live events.

## Error format

Expected application errors use:

```json
{
  "error": "Human-readable error."
}
```

HTTP status conventions:

| Status | Meaning                                   |
| ------ | ----------------------------------------- |
| `400`  | invalid or missing approval/data          |
| `404`  | resource not found                        |
| `409`  | resource state conflict                   |
| `503`  | optional server dependency not configured |
