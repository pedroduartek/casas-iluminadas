-- Content waiting for a moderator (approval mode or a publishing surge). Stored as status 'hidden' with pending = 1.
ALTER TABLE houses ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comments ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;

-- Ratings that arrived in a burst are kept but do not count until a moderator accepts them.
ALTER TABLE ratings ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_ratings_recent ON ratings (house_id, created_at);

-- A report is reviewed once a moderator approves or removes its target.
ALTER TABLE reports ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0;

-- Reporters whose reports a moderator rejected. With enough strikes their reports no longer hide anything on their own.
CREATE TABLE reporter_strikes (
  reporter_hash TEXT PRIMARY KEY,
  strikes       INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL
);
