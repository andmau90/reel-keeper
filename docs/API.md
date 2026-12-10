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

`sourcePath` is either a loose video filename or a direct movie-folder path.
`videoPath` is `null` for multi-video folders.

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

`accepted` is `true` when the persisted TMDB match is still present among the
item's candidates. `acceptedTmdbId` contains that candidate ID, or `null`
otherwise.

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
`moveStatus` is `no_op` when the layout is already correct and `review` when a
collision or ambiguous layout prevents the move.

The candidate and video availability rules are the same as the manual metadata
endpoint.

Candidate objects now also include `overview`, `posterPath`, and
`backdropPath` when TMDB supplies them.

## Library

### `GET /api/library`

Returns direct movie folders and loose root videos found by the shallow library scan.

Response shape:

```json
{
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
  ]
}
```

`posterUrl`, `title`, and `plot` come from local poster and NFO files. They are
null or absent when the associated file or metadata is unavailable.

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
artwork), and `organizing` (movie folder placement). Paths are relative to the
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
