-- THAI HELI-VFR EFB — account + sync storage (Cloudflare D1). Idempotent: applied on every deploy.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  pw_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  iter INTEGER NOT NULL,
  recovery_hash TEXT NOT NULL,
  created INTEGER NOT NULL,
  failed INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  device TEXT,
  created INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
-- one row per synced key (value = JSON text); rev = server time of the last change, for incremental pulls
CREATE TABLE IF NOT EXISTS items (
  user_id INTEGER NOT NULL,
  k TEXT NOT NULL,
  v TEXT NOT NULL,
  updated INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  PRIMARY KEY (user_id, k)
);
CREATE INDEX IF NOT EXISTS items_rev ON items(user_id, rev);
-- automatic daily backups (last 14 kept per user)
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS snapshots_user ON snapshots(user_id, created);
CREATE TABLE IF NOT EXISTS signups (ip TEXT NOT NULL, at INTEGER NOT NULL);
-- admin: role ('user' | 'admin'), suspension, admin note, last activity (the owner comes from the SYNC_ADMIN secret,
-- or is the oldest account when it is not set)
CREATE TABLE IF NOT EXISTS user_meta (
  user_id INTEGER PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'user',
  disabled INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  last_active INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  admin TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL
);
-- live NOTAMs for signed-in members (written by the "Update live NOTAM" Action, read by GET /notam/live):
-- the JSON is stored in parts of one batch (D1 limits a statement to 100 KB); meta points at the current batch
CREATE TABLE IF NOT EXISTS notam_live_part (batch INTEGER NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (batch, part));
CREATE TABLE IF NOT EXISTS notam_live_meta (id INTEGER PRIMARY KEY, batch INTEGER NOT NULL, fetched INTEGER NOT NULL, count INTEGER NOT NULL);
