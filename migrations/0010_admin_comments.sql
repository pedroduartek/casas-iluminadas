-- Comments the admin writes from the admin board: shown as "Admin" with the admin's own character.
ALTER TABLE comments ADD COLUMN admin INTEGER NOT NULL DEFAULT 0;
