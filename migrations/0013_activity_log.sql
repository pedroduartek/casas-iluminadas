-- What visitors did (new houses, photos, comments, ratings, reports, visits), for the admin's Activity tab.
-- network_hash is the same salted hash stored as creator_hash, so one network can be followed across actions.
-- Kept for 90 days (cleaned daily).
CREATE TABLE activity_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  action       TEXT NOT NULL,
  house_id     TEXT NOT NULL DEFAULT '',
  target_id    TEXT NOT NULL DEFAULT '',
  detail       TEXT NOT NULL DEFAULT '{}',
  network_hash TEXT NOT NULL DEFAULT '',
  pending      INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_activity_created ON activity_log (created_at);
CREATE INDEX idx_activity_action ON activity_log (action, id);
CREATE INDEX idx_activity_network ON activity_log (network_hash, id);

-- History from before the log existed, gathered first and then copied oldest first so ids follow time.
-- Older items lack some details: ratings, reports and visits have no network that matches creator_hash,
-- and visits only have their day.
CREATE TABLE activity_backfill (
  action TEXT, house_id TEXT, target_id TEXT, detail TEXT, network_hash TEXT, pending INTEGER, created_at INTEGER
);

INSERT INTO activity_backfill
SELECT 'house_new', h.id, h.id,
       (SELECT json_object('photos', COALESCE(SUM(p.kind = 'photo'), 0), 'videos', COALESCE(SUM(p.kind = 'video'), 0))
          FROM photos p WHERE p.house_id = h.id AND p.created_at = h.created_at AND p.sort_id IS NULL),
       h.creator_hash, h.pending, h.created_at
  FROM houses h;

INSERT INTO activity_backfill
SELECT 'photos_new', p.house_id, MIN(p.id),
       json_object('photos', SUM(p.kind = 'photo'), 'videos', SUM(p.kind = 'video')),
       p.creator_hash, MAX(p.pending), p.created_at
  FROM photos p JOIN houses h ON h.id = p.house_id
 WHERE p.sort_id IS NULL AND p.created_at != h.created_at
 GROUP BY p.house_id, p.creator_hash, p.created_at;

INSERT INTO activity_backfill
SELECT 'comment_new', c.house_id, c.id, json_object('author', c.author, 'text', substr(c.body, 1, 200)),
       c.creator_hash, c.pending, c.created_at
  FROM comments c WHERE c.admin = 0;

INSERT INTO activity_backfill
SELECT 'rating_new', r.house_id, '', json_object('stars', r.stars, 'held', json(CASE r.held WHEN 0 THEN 'false' ELSE 'true' END)),
       '', 0, r.updated_at
  FROM ratings r;

INSERT INTO activity_backfill
SELECT 'report',
       CASE rp.target_type WHEN 'house' THEN rp.target_id
         WHEN 'photo' THEN (SELECT house_id FROM photos WHERE id = rp.target_id)
         ELSE (SELECT house_id FROM comments WHERE id = rp.target_id) END,
       rp.target_id, json_object('type', rp.target_type, 'reason', rp.reason, 'text', rp.details), '', 0, rp.created_at
  FROM reports rp;

INSERT INTO activity_backfill
SELECT 'view', v.house_id, '', '{}', '', 0, v.day * 86400 FROM house_views v;

INSERT INTO activity_log (action, house_id, target_id, detail, network_hash, pending, created_at)
SELECT action, COALESCE(house_id, ''), target_id, detail, network_hash, pending, created_at
  FROM activity_backfill
 WHERE created_at > CAST(strftime('%s', 'now') AS INTEGER) - 90 * 86400
 ORDER BY created_at;

DROP TABLE activity_backfill;
