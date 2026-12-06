-- A photo row can also be a short video; its thumbnail stays a JPEG (the video's first frame).
ALTER TABLE photos ADD COLUMN kind TEXT NOT NULL DEFAULT 'photo';
ALTER TABLE photos ADD COLUMN mime TEXT NOT NULL DEFAULT 'image/jpeg';
