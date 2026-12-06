-- Casas com decorações de Natal
CREATE TABLE houses (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  address       TEXT NOT NULL DEFAULT '',
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden', 'deleted')),
  report_count  INTEGER NOT NULL DEFAULT 0,
  rating_sum    INTEGER NOT NULL DEFAULT 0,
  rating_count  INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  photo_count   INTEGER NOT NULL DEFAULT 0,
  cover_photo_id TEXT,
  creator_hash  TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_houses_geo ON houses (status, lat, lng);
CREATE INDEX idx_houses_created ON houses (created_at);

CREATE TABLE photos (
  id           TEXT PRIMARY KEY,
  house_id     TEXT NOT NULL REFERENCES houses (id),
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  bytes        INTEGER NOT NULL,
  thumb_bytes  INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden', 'deleted')),
  report_count INTEGER NOT NULL DEFAULT 0,
  creator_hash TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_photos_house ON photos (house_id, status, created_at);
CREATE INDEX idx_photos_created ON photos (created_at);

CREATE TABLE comments (
  id           TEXT PRIMARY KEY,
  house_id     TEXT NOT NULL REFERENCES houses (id),
  author       TEXT NOT NULL,
  body         TEXT NOT NULL,
  body_hash    TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden', 'deleted')),
  report_count INTEGER NOT NULL DEFAULT 0,
  creator_hash TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_comments_house ON comments (house_id, status, created_at);
CREATE INDEX idx_comments_created ON comments (created_at);
CREATE INDEX idx_comments_dedupe ON comments (creator_hash, body_hash, created_at);

CREATE TABLE ratings (
  house_id   TEXT NOT NULL REFERENCES houses (id),
  voter_hash TEXT NOT NULL,
  stars      INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (house_id, voter_hash)
);

CREATE TABLE reports (
  target_type   TEXT NOT NULL CHECK (target_type IN ('house', 'photo', 'comment')),
  target_id     TEXT NOT NULL,
  reporter_hash TEXT NOT NULL,
  reason        TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_id, reporter_hash)
);

CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);
CREATE INDEX idx_rate_limits_window ON rate_limits (window_start);
