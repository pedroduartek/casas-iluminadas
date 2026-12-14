-- Ranking score: the lower bound of a Bayesian credible interval for a house's average rating
-- (Evan Miller, "Ranking Items With Star Ratings"): one ghost rating on each of the 5 stars, then the
-- mean minus 1.65 standard errors. Few ratings mean a wide interval and a low score, so a single
-- 5-star vote never beats a house loved by many. Kept up to date by refreshHouseStats (src/stats.ts).
ALTER TABLE houses ADD COLUMN rating_score REAL NOT NULL DEFAULT 0;

UPDATE houses SET rating_score = (
  SELECT (s + 15.0) / (n + 5)
         - 1.65 * sqrt(max((q + 55.0) / (n + 5) - ((s + 15.0) / (n + 5)) * ((s + 15.0) / (n + 5)), 0) / (n + 6))
    FROM (SELECT COALESCE(SUM(stars), 0) AS s, COALESCE(SUM(stars * stars), 0) AS q, COUNT(*) AS n
            FROM ratings WHERE ratings.house_id = houses.id AND held = 0)
);
