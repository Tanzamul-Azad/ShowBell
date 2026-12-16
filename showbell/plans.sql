CREATE TABLE IF NOT EXISTS seat_plans(
 device TEXT PRIMARY KEY, started INTEGER NOT NULL, token TEXT NOT NULL,
 show_id TEXT NOT NULL, choice TEXT NOT NULL, expires INTEGER NOT NULL,
 state TEXT NOT NULL, due INTEGER, attempts INTEGER DEFAULT 0, checked INTEGER
);
CREATE INDEX IF NOT EXISTS seat_plans_due ON seat_plans(due) WHERE due IS NOT NULL;
