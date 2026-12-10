CREATE TABLE metadata_state_history (
  batch_id TEXT PRIMARY KEY REFERENCES operation_batches(id) ON DELETE CASCADE,
  video_path TEXT NOT NULL,
  previous_tmdb_id INTEGER,
  previous_locked_fields TEXT,
  previous_updated_at TEXT
);
