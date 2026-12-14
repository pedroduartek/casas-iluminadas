-- Each house belongs to one season of one year: the map, list, front page and contest only show the
-- active season's houses of the current year. Older houses stay in the database, off the site.
-- A Christmas house registered in early January still belongs to the Christmas just gone (same rule
-- as the contest: the nearest closing day), so the backfill moves the first half of a year back.
ALTER TABLE houses ADD COLUMN season_year INTEGER NOT NULL DEFAULT 0;

UPDATE houses SET season_year =
  CAST(strftime('%Y', created_at, 'unixepoch') AS INTEGER)
  - CASE
      WHEN season = 'christmas' AND CAST(strftime('%m', created_at, 'unixepoch') AS INTEGER) < 7 THEN 1
      WHEN season = 'halloween' AND CAST(strftime('%m', created_at, 'unixepoch') AS INTEGER) < 5 THEN 1
      ELSE 0
    END;

CREATE INDEX idx_houses_edition ON houses (status, season, season_year);
