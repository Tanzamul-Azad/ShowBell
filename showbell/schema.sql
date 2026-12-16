CREATE TABLE IF NOT EXISTS desk (
 id INTEGER PRIMARY KEY CHECK(id=1),
 watch TEXT, started INTEGER, updated INTEGER, hits TEXT, alerted INTEGER,
 message TEXT, link TEXT, due INTEGER, status TEXT, delivery TEXT, lease INTEGER DEFAULT 0,
 topic TEXT, enabled INTEGER DEFAULT 0, tested INTEGER DEFAULT 0, attempt INTEGER DEFAULT 0
);
INSERT OR IGNORE INTO desk(id) VALUES(1);
