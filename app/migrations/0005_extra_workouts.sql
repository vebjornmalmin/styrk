CREATE TABLE extra_workouts (
  id INTEGER PRIMARY KEY,
  performer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trainer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  activity TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX extra_history ON extra_workouts(performer_id, id);
