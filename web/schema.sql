-- D1 schema for the web app's share links. Apply once (and again after any change; every statement is idempotent):
--   npx wrangler@4 d1 execute bspice-app-links --remote --file=web/schema.sql
CREATE TABLE IF NOT EXISTS shares (
  id      TEXT PRIMARY KEY,      -- 8 random letters and digits
  payload TEXT NOT NULL,         -- the text after "#c=" in a share link (compressed circuit), stored as it came
  created INTEGER NOT NULL       -- unix seconds
);
-- Daily counters for the creation caps. key is 'all' (every link of the day) or 'ip:<hash>' (SHA-256 of the day, a salt
-- and the address: the address itself is never stored). Rows of earlier days are deleted as new links are made.
CREATE TABLE IF NOT EXISTS quota (
  day TEXT NOT NULL,             -- UTC date, YYYY-MM-DD
  key TEXT NOT NULL,
  n   INTEGER NOT NULL,
  PRIMARY KEY (day, key)
);
-- Bytes stored in shares, for the ceiling (MAX_TOTAL_BYTES); recounted by the daily clean-up.
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, n INTEGER NOT NULL);
INSERT OR IGNORE INTO meta (k, n) VALUES ('bytes', 0);
-- the daily expiry deletes by age
CREATE INDEX IF NOT EXISTS shares_created ON shares (created);
-- The delete key of each link made since short links can be deleted: a SHA-256 (hex) of the random key the Worker gave the
-- browser that made the link. Only that browser has the key. Links made before have no row here and cannot be deleted
-- from the app. Apply this file before deploying the Worker that writes it (the Worker makes links without a key while
-- the table is missing).
CREATE TABLE IF NOT EXISTS share_keys (
  id       TEXT PRIMARY KEY,     -- the link's id (shares.id)
  key_hash TEXT NOT NULL,        -- SHA-256 of the delete key, 64 hex characters
  created  INTEGER NOT NULL      -- unix seconds, for the expiry
);
