-- Visits: one per network, house and day. The table only holds the last two days (cleaned daily).
ALTER TABLE houses ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0;
CREATE TABLE house_views (
  house_id TEXT NOT NULL,
  viewer_hash TEXT NOT NULL,
  day INTEGER NOT NULL,
  PRIMARY KEY (house_id, viewer_hash, day)
) WITHOUT ROWID;
