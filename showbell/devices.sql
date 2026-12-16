CREATE TABLE IF NOT EXISTS alerts (
 device TEXT PRIMARY KEY, watch TEXT, started INTEGER, updated INTEGER,
 hits TEXT, alerted INTEGER, status TEXT, lease INTEGER DEFAULT 0,
 subscription TEXT, attempt INTEGER DEFAULT 0, due INTEGER, delivery TEXT,
 expires INTEGER
);
CREATE INDEX IF NOT EXISTS alerts_pending ON alerts(lease,updated) WHERE watch IS NOT NULL;
-- Carry forward the original Doomsday schedule only. Never copy any contact information.
INSERT OR IGNORE INTO alerts (device,watch,started,updated,hits,alerted,status)
 SELECT 'preset',watch,started,updated,hits,alerted,status FROM desk
 WHERE id=1 AND json_extract(watch,'$.film')='avengers-doomsday'
 AND json_extract(watch,'$.count')=2 AND json_extract(watch,'$.branches')='[0,1]';
