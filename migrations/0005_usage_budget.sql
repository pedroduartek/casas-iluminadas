-- Running totals that keep the site inside Cloudflare's free tier.
CREATE TABLE usage_counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

INSERT INTO usage_counters (name, value)
SELECT 'photo_bytes', COALESCE(SUM(bytes + thumb_bytes), 0) FROM photos WHERE status != 'deleted';
