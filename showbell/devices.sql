CREATE TABLE IF NOT EXISTS alerts (
 device TEXT PRIMARY KEY, watch TEXT, started INTEGER, updated INTEGER,
 hits TEXT, alerted INTEGER, status TEXT, lease INTEGER DEFAULT 0,
 subscription TEXT, attempt INTEGER DEFAULT 0, due INTEGER, delivery TEXT,
 expires INTEGER
);
CREATE INDEX IF NOT EXISTS alerts_pending ON alerts(lease,updated) WHERE watch IS NOT NULL;
