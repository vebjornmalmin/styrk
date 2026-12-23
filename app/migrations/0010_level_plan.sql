-- Empty plans retain the original weekly progression.
ALTER TABLE programs ADD COLUMN level_plan TEXT NOT NULL DEFAULT '[]';
-- Number of completions already spent on previous levels.
ALTER TABLE level_ups ADD COLUMN sessions_used INTEGER;
