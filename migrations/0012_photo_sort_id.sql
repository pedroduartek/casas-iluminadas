-- A rotated photo is stored again under a new id; it keeps the original id here so it keeps its place in the house.
ALTER TABLE photos ADD COLUMN sort_id TEXT;
