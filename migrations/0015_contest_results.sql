-- The contest ranking, frozen at the close: every rated house of the season and year, in order.
-- Places shown to visitors are counted over the houses still visible, so a house removed later
-- (fraud, or the owner asking) leaves no gap.
CREATE TABLE contest_results (
  season       TEXT NOT NULL,
  year         INTEGER NOT NULL,
  rank         INTEGER NOT NULL,
  house_id     TEXT NOT NULL REFERENCES houses (id),
  rating_sum   INTEGER NOT NULL,
  rating_count INTEGER NOT NULL,
  PRIMARY KEY (season, year, rank),
  UNIQUE (season, year, house_id)
);
CREATE INDEX idx_contest_results_house ON contest_results (house_id);
