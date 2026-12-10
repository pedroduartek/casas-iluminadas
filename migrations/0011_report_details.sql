-- Optional free text a person adds to a report; only the admin sees it.
ALTER TABLE reports ADD COLUMN details TEXT NOT NULL DEFAULT '';
