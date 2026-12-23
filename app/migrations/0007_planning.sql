ALTER TABLE users ADD COLUMN planning INTEGER NOT NULL DEFAULT 0 CHECK (planning IN (0,1));

-- Only the most recent link can claim a prepared plan.
CREATE TRIGGER replace_plan_link AFTER INSERT ON invitations
WHEN NEW.role='performer' AND NEW.for_user IS NOT NULL
BEGIN
  UPDATE invitations SET revoked_at=datetime('now')
  WHERE for_user=NEW.for_user AND id<>NEW.id AND used_at IS NULL AND revoked_at IS NULL;
END;
