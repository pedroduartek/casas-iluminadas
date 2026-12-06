-- Items a moderator approved are never hidden again by reports alone.
ALTER TABLE houses ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE houses ADD COLUMN reviewed_reports INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN reviewed_reports INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comments ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comments ADD COLUMN reviewed_reports INTEGER NOT NULL DEFAULT 0;

-- The network a rating came from, to cap ratings per network per house.
ALTER TABLE ratings ADD COLUMN network_hash TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_ratings_network ON ratings (house_id, network_hash);
