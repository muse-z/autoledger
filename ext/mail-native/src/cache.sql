.timeout 3000
CREATE TABLE IF NOT EXISTS ai_cache(
    id TEXT PRIMARY KEY, response TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
DELETE FROM ai_cache WHERE created_at < strftime('%s','now') - 604800;
