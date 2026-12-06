-- Each house belongs to one season. Houses registered before seasons existed are Christmas houses.
ALTER TABLE houses ADD COLUMN season TEXT NOT NULL DEFAULT 'christmas' CHECK (season IN ('christmas', 'halloween'));
DROP INDEX IF EXISTS idx_houses_geo;
CREATE INDEX idx_houses_geo ON houses (status, season, lat, lng);

-- Site settings changed from the admin board (active season, report threshold, contact email).
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO settings (key, value, updated_at) VALUES ('season', 'christmas', 0);

-- Networks blocked from publishing. Holds the same salted hash stored as creator_hash.
CREATE TABLE blocked_networks (
  network_hash TEXT PRIMARY KEY,
  reason       TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);

-- What the moderators did, newest first in the board.
CREATE TABLE admin_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action      TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id   TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_admin_log_created ON admin_log (created_at);

-- The report reason now covers any season.
UPDATE reports SET reason = 'not_seasonal' WHERE reason = 'not_christmas';
