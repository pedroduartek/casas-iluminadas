-- When the lights are on: 'sunset' or 'HH:MM' for the start, 'HH:MM' for the end. Both optional.
ALTER TABLE houses ADD COLUMN lights_on TEXT;
ALTER TABLE houses ADD COLUMN lights_off TEXT;
-- SHA-256 of the stored file, so the same photo is not added twice to one house.
ALTER TABLE photos ADD COLUMN content_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_photos_house_hash ON photos (house_id, content_hash);
