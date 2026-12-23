-- Retain completed workouts and the plan that applied to each past week.
ALTER TABLE sessions ADD COLUMN first_week TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN end_week TEXT;
CREATE INDEX sessions_by_program ON sessions(program_id, end_week);
