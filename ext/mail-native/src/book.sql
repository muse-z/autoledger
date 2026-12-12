.timeout 3000
CREATE TABLE IF NOT EXISTS books(
  revision INTEGER PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body)),
  saved_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
