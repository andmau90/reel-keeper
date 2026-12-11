CREATE TABLE media_overrides (
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'episode')),
  source_key TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  title TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (media_type, source_key)
);

CREATE TABLE recognition_jobs (
  inbox_id TEXT PRIMARY KEY REFERENCES inbox_items(id) ON DELETE CASCADE,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_recognition_jobs_next_attempt
  ON recognition_jobs(next_attempt_at);
