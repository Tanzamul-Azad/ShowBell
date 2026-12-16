-- Check each film once per minute, whatever the number of watches.
-- Watcher rows are read only when a film's selling shows change, and written only when something changed.
ALTER TABLE alerts ADD COLUMN movie AS (json_extract(watch,'$.id'));
ALTER TABLE alerts ADD COLUMN seen TEXT;
ALTER TABLE alerts ADD COLUMN notified INTEGER;
ALTER TABLE alerts ADD COLUMN fresh TEXT;
ALTER TABLE alerts ADD COLUMN recheck INTEGER;
ALTER TABLE channel_messages ADD COLUMN claim TEXT;
CREATE INDEX IF NOT EXISTS alerts_movie ON alerts(movie,updated) WHERE watch IS NOT NULL;
CREATE INDEX IF NOT EXISTS alerts_due ON alerts(due) WHERE due IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_claim ON channel_messages(claim) WHERE claim IS NOT NULL;
-- Shows already announced to existing watches must not be announced again.
UPDATE alerts SET notified=alerted,
 seen=(SELECT json_group_array(json_extract(value,'$.id')) FROM json_each(alerts.hits))
 WHERE alerted IS NOT NULL AND hits IS NOT NULL AND json_valid(hits);
CREATE TABLE IF NOT EXISTS movie_checks (
 movie TEXT PRIMARY KEY, checked INTEGER NOT NULL, status TEXT, signature TEXT
);
-- A later alert for new matching shows. The first alert still uses channel_release.
CREATE TRIGGER IF NOT EXISTS channel_more AFTER UPDATE OF notified ON alerts
WHEN OLD.alerted IS NOT NULL AND NEW.notified IS NOT NULL AND NEW.notified IS NOT OLD.notified AND NEW.device NOT LIKE 'trial:%'
BEGIN
 INSERT OR IGNORE INTO channel_messages(id,device,kind,started,event,body,due,expires)
 SELECT lower(hex(randomblob(16))),device,kind,NEW.started,'more','',NEW.notified,NEW.notified+900
 FROM channels WHERE device=NEW.device AND confirmed IS NOT NULL AND expires>NEW.notified;
END;
DROP TRIGGER IF EXISTS channel_cancel;
CREATE TRIGGER channel_cancel AFTER UPDATE OF started ON alerts
WHEN NEW.started IS NOT OLD.started
BEGIN
 DELETE FROM channel_messages WHERE device=OLD.device AND event IN ('release','more');
END;
