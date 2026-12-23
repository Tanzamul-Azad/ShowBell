-- Choices made in the Telegram chat before an alert starts. One unfinished setup per chat, kept for a day.
CREATE TABLE IF NOT EXISTS bot_drafts (
 chat TEXT PRIMARY KEY, draft TEXT NOT NULL, expires INTEGER NOT NULL
);
