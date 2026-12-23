CREATE TABLE training_alerts (
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('performer','instructor')),
  missed_day INTEGER NOT NULL CHECK (missed_day IN (0,1)),
  empty_week INTEGER NOT NULL CHECK (empty_week IN (0,1)),
  PRIMARY KEY (user_id, role),
  FOREIGN KEY (user_id, role) REFERENCES user_roles(user_id, role) ON DELETE CASCADE
);

-- One follow-up per participant and date, even when cron retries.
ALTER TABLE notifications ADD COLUMN training_event TEXT;
CREATE UNIQUE INDEX notifications_training_event ON notifications(user_id, training_event)
  WHERE training_event IS NOT NULL;
CREATE INDEX checkoffs_week ON checkoffs(performer_id, week_start);

CREATE TABLE training_alert_settings (
  id INTEGER PRIMARY KEY CHECK (id=1),
  missed_day INTEGER NOT NULL CHECK (missed_day IN (0,1)),
  empty_week INTEGER NOT NULL CHECK (empty_week IN (0,1))
);
INSERT INTO training_alert_settings VALUES (1,1,1);
