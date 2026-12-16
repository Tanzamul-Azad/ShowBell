CREATE TABLE IF NOT EXISTS schedule_failures (
 movie TEXT PRIMARY KEY, failures INTEGER NOT NULL, retry_at INTEGER NOT NULL
);
