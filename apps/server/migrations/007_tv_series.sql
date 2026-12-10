ALTER TABLE inbox_items ADD COLUMN media_type TEXT NOT NULL DEFAULT 'movie'
  CHECK (media_type IN ('movie', 'episode'));
ALTER TABLE movie_metadata_state ADD COLUMN media_type TEXT NOT NULL DEFAULT 'movie'
  CHECK (media_type IN ('movie', 'episode'));
ALTER TABLE metadata_state_history ADD COLUMN previous_media_type TEXT NOT NULL DEFAULT 'movie'
  CHECK (previous_media_type IN ('movie', 'episode'));
