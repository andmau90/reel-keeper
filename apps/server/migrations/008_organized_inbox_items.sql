CREATE TABLE inbox_items_new (
  id TEXT PRIMARY KEY,
  source_path TEXT NOT NULL UNIQUE,
  video_path TEXT,
  file_signature TEXT NOT NULL,
  stable_intervals INTEGER NOT NULL DEFAULT 0 CHECK (stable_intervals >= 0),
  last_sampled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN (
      'observing',
      'queued',
      'processing',
      'candidates_found',
      'needs_review',
      'error',
      'missing',
      'organized'
    )
  ),
  parsed_title TEXT,
  parsed_year INTEGER,
  candidates TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(candidates)),
  review_reason TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'movie'
    CHECK (media_type IN ('movie', 'episode'))
);

INSERT INTO inbox_items_new (
  id, source_path, video_path, file_signature, stable_intervals,
  last_sampled_at, status, parsed_title, parsed_year, candidates,
  review_reason, error_message, created_at, updated_at, last_seen_at,
  media_type
)
SELECT
  id, source_path, video_path, file_signature, stable_intervals,
  last_sampled_at, status, parsed_title, parsed_year, candidates,
  review_reason, error_message, created_at, updated_at, last_seen_at,
  media_type
FROM inbox_items;

DROP TABLE inbox_items;
ALTER TABLE inbox_items_new RENAME TO inbox_items;

CREATE INDEX inbox_items_status_updated_idx
  ON inbox_items(status, updated_at);
