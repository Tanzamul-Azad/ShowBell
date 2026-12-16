CREATE TABLE IF NOT EXISTS push (
 id INTEGER PRIMARY KEY CHECK(id=1), publicKey TEXT, privateKey TEXT, sub TEXT,
 client TEXT, started INTEGER, due INTEGER, result TEXT
);
CREATE TRIGGER IF NOT EXISTS new_show AFTER UPDATE OF alerted ON desk
WHEN NEW.alerted IS NOT NULL AND OLD.alerted IS NULL
BEGIN
 UPDATE push SET started=NEW.started,due=NEW.alerted,result=NULL WHERE sub IS NOT NULL;
END;
CREATE TRIGGER IF NOT EXISTS reset_show AFTER UPDATE OF started ON desk
BEGIN
 UPDATE push SET due=NULL,result=NULL,started=NULL;
END;
