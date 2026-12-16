-- Feedback from the site. The Gmail sender mails it to its own account as a digest.
-- Kept for 180 days so it can also be read with wrangler d1 execute.
CREATE TABLE IF NOT EXISTS feedback (
 id TEXT PRIMARY KEY, created INTEGER NOT NULL, topic TEXT NOT NULL, message TEXT NOT NULL,
 contact TEXT, context TEXT, due INTEGER, sent INTEGER, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS feedback_due ON feedback(due) WHERE sent IS NULL;
