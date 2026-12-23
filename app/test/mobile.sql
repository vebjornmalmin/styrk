INSERT INTO groups (id) VALUES (1);
INSERT INTO users (id, name, webauthn_id) VALUES
  (1, 'Liv', 'liv'), (2, 'Per', 'per'), (3, 'Ada', 'ada'), (4, 'Eli', 'eli'),
  (5, 'Ida', 'ida'), (6, 'Tom', 'tom');
INSERT INTO user_roles SELECT id, CASE WHEN id <= 2 THEN 'instructor' ELSE 'performer' END FROM users;
INSERT INTO group_members SELECT 1, user_id, role FROM user_roles;
INSERT INTO programs (id, group_id, performer_id) SELECT id, 1, id FROM users WHERE id > 2;
INSERT INTO sessions (id, program_id, name) SELECT id, id, 'Ukens økt' FROM programs;
WITH RECURSIVE positions(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM positions WHERE n < 12)
INSERT INTO exercises (session_id, position, name, dose)
SELECT id, n, 'Øvelse ' || n, '3 × 10' FROM sessions CROSS JOIN positions WHERE id IN (3, 4);
