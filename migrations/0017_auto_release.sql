-- When held content is published on its own (seconds). Set only for content held because of a publishing
-- surge; NULL waits for a moderator (approval mode, insults).
ALTER TABLE houses ADD COLUMN release_at INTEGER;
ALTER TABLE photos ADD COLUMN release_at INTEGER;
ALTER TABLE comments ADD COLUMN release_at INTEGER;
