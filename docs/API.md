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

## Library

### `GET /api/library`

Returns direct movie folders found by the shallow library scan.

Response shape:

```json
{
  "folders": [
    {
      "folderPath": "Movie (2024)",
      "videoPaths": ["Movie (2024)/Movie (2024).mkv"],
      "companions": ["Movie (2024)/poster.jpg"],
      "inboxItemId": "uuid"
    }
  ]
}
```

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
