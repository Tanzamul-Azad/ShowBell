CREATE TABLE IF NOT EXISTS channels (
 device TEXT NOT NULL, kind TEXT NOT NULL, destination TEXT,
 challenge TEXT UNIQUE, deadline INTEGER, attempts INTEGER DEFAULT 0,
 requested INTEGER DEFAULT 0, confirmed INTEGER, last_test INTEGER DEFAULT 0,
 expires INTEGER NOT NULL, optout TEXT UNIQUE, PRIMARY KEY(device,kind)
);
CREATE INDEX IF NOT EXISTS channels_recipient ON channels(kind,destination);
CREATE TABLE IF NOT EXISTS channel_messages (
 id TEXT PRIMARY KEY, device TEXT NOT NULL, kind TEXT NOT NULL,
 started INTEGER, event TEXT NOT NULL, body TEXT NOT NULL,
 due INTEGER, attempts INTEGER DEFAULT 0, expires INTEGER NOT NULL, result TEXT
);
CREATE INDEX IF NOT EXISTS channel_pending ON channel_messages(kind,due) WHERE due IS NOT NULL;
CREATE TABLE IF NOT EXISTS channel_limits (
 key TEXT PRIMARY KEY, n INTEGER DEFAULT 0, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_service (
 id INTEGER PRIMARY KEY CHECK(id=1), fingerprint TEXT NOT NULL,
 heartbeat INTEGER DEFAULT 0, remaining INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS channel_history ON channel_messages(device,kind);
CREATE TRIGGER IF NOT EXISTS channel_disconnect AFTER DELETE ON channels
BEGIN
 DELETE FROM channel_messages WHERE device=OLD.device AND kind=OLD.kind;
END;
CREATE TRIGGER IF NOT EXISTS channel_release AFTER UPDATE OF alerted ON alerts
WHEN OLD.alerted IS NULL AND NEW.alerted IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO channel_messages(id,device,kind,started,event,body,due,expires)
 SELECT lower(hex(randomblob(16))),device,kind,NEW.started,'release','',NEW.alerted,NEW.alerted+900
 FROM channels WHERE device=NEW.device AND confirmed IS NOT NULL AND expires>NEW.alerted;
END;
CREATE TRIGGER IF NOT EXISTS channel_cancel AFTER UPDATE OF started ON alerts
WHEN NEW.started IS NOT OLD.started
BEGIN
 DELETE FROM channel_messages WHERE device=OLD.device AND event='release';
END;
