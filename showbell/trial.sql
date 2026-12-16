-- A separate watch for a live test. Resolve recipients at delivery using the owner's channels.
CREATE TRIGGER IF NOT EXISTS channel_trial AFTER UPDATE OF alerted ON alerts
WHEN NEW.device LIKE 'trial:%' AND OLD.alerted IS NULL AND NEW.alerted IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO channel_messages(id,device,kind,started,event,body,due,expires)
 SELECT lower(hex(randomblob(16))),device,kind,NEW.started,'trial','',NEW.alerted,NEW.alerted+600
 FROM channels WHERE device=substr(NEW.device,7) AND confirmed IS NOT NULL AND confirmed<=CAST(NEW.started/1000 AS INTEGER) AND expires>NEW.alerted;
END;
