ALTER TABLE metadata_state_history ADD COLUMN current_video_path TEXT;

CREATE TABLE inbox_move_history (
  batch_id TEXT PRIMARY KEY REFERENCES operation_batches(id) ON DELETE CASCADE,
  inbox_id TEXT NOT NULL,
  previous_source_path TEXT NOT NULL,
  previous_video_path TEXT,
  previous_file_signature TEXT NOT NULL,
  previous_status TEXT NOT NULL,
  previous_stable_intervals INTEGER NOT NULL CHECK (previous_stable_intervals >= 0)
);
