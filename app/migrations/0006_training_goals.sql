CREATE TABLE training_goals (
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  first_week TEXT NOT NULL,
  target INTEGER CHECK(target BETWEEN 1 AND 7),
  weeks INTEGER NOT NULL CHECK(weeks BETWEEN 1 AND 52),
  cumulative INTEGER NOT NULL CHECK(cumulative IN (0,1)),
  PRIMARY KEY(program_id, first_week)
);

-- Each workout can count only once, under the goal in effect that Monday.
CREATE VIEW reached_weeks AS
SELECT c.performer_id, c.week_start
FROM completions c
JOIN sessions s ON s.id = c.session_id
WHERE s.first_week <= c.week_start AND (s.end_week IS NULL OR s.end_week > c.week_start)
GROUP BY c.performer_id, c.week_start, s.program_id
HAVING COUNT(*) >= min(
  COALESCE((SELECT g.target FROM training_goals g WHERE g.program_id=s.program_id
    AND g.first_week<=c.week_start ORDER BY g.first_week DESC LIMIT 1), 7),
  (SELECT COUNT(*) FROM sessions p WHERE p.program_id=s.program_id AND p.first_week<=c.week_start
    AND (p.end_week IS NULL OR p.end_week>c.week_start))
);
