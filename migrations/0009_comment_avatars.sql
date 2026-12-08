-- Each comment gets one of 20 characters (elves at Christmas, Halloween figures), drawn at random when saved.
ALTER TABLE comments ADD COLUMN avatar INTEGER NOT NULL DEFAULT 0;
-- Comments written before this feature get one at random too.
UPDATE comments SET avatar = abs(random()) % 20;
