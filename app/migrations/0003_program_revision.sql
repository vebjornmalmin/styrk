ALTER TABLE programs ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;

-- Abort the whole D1 batch if another instructor saved after the editor loaded.
CREATE TRIGGER check_program_revision BEFORE UPDATE OF revision ON programs
WHEN NEW.revision != OLD.revision + 1
BEGIN
  SELECT RAISE(ABORT, 'stale_program_revision');
END;
