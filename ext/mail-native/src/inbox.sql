.timeout 5000
CREATE TABLE IF NOT EXISTS mail_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 digest TEXT UNIQUE NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 received INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS mail_progress (
 id INTEGER PRIMARY KEY CHECK(id=1), validity INTEGER NOT NULL, uid INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS background_drive (
 id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL CHECK(json_valid(body))
);
