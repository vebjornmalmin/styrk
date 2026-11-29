-- Styrk: first schema. Streaks and levels are computed from completions;
-- level_ups only records that a celebration was earned, so it is shown once
-- and a level never goes back down.

-- No email or password: people log in with a passkey on their phone.
CREATE TABLE users (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  webauthn_id  TEXT NOT NULL UNIQUE,   -- random passkey user handle, base64url
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Passkeys. One person can have several (a new phone, a tablet).
CREATE TABLE credentials (
  id            TEXT PRIMARY KEY,     -- credential ID, base64url
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key    BLOB NOT NULL,
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at  TEXT
);
CREATE INDEX credentials_user ON credentials(user_id);

-- Login sessions. The cookie holds a random token; only its hash is stored.
CREATE TABLE auth_sessions (
  token_hash    TEXT PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  expires_at    TEXT NOT NULL
);
CREATE INDEX auth_sessions_user ON auth_sessions(user_id);

-- Single-use WebAuthn challenges, valid for a few minutes.
CREATE TABLE auth_challenges (
  id             TEXT PRIMARY KEY,
  challenge      TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  invitation_id  INTEGER,
  webauthn_id    TEXT,
  expires_at     TEXT NOT NULL
);

-- Global roles. A person can hold several (an admin is usually an instructor too).
CREATE TABLE user_roles (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     TEXT NOT NULL CHECK (role IN ('admin', 'instructor', 'performer')),
  PRIMARY KEY (user_id, role)
);

-- A group is an instructor, their co-instructors and their performers.
-- Every instructor in a group follows every performer in it.
CREATE TABLE groups (
  id          INTEGER PRIMARY KEY,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE group_members (
  group_id  INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('instructor', 'performer')),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members(user_id);

-- One program per performer.
CREATE TABLE programs (
  id               INTEGER PRIMARY KEY,
  group_id         INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  performer_id     INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  weeks_per_level  INTEGER NOT NULL DEFAULT 8 CHECK (weeks_per_level BETWEEN 1 AND 52),
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  id                 INTEGER PRIMARY KEY,
  program_id         INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  position           INTEGER NOT NULL DEFAULT 0,
  name               TEXT NOT NULL,
  suggested_weekday  INTEGER NOT NULL DEFAULT 1 CHECK (suggested_weekday BETWEEN 0 AND 6) -- 0 = Monday
);

CREATE TABLE exercises (
  id          INTEGER PRIMARY KEY,
  session_id  INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  name        TEXT NOT NULL,
  dose        TEXT NOT NULL DEFAULT '',   -- e.g. "3 × 10"
  weight      TEXT NOT NULL DEFAULT '',   -- e.g. "10 kg" or "kroppsvekt"
  how_to      TEXT NOT NULL DEFAULT ''
);

CREATE TABLE photos (
  id          INTEGER PRIMARY KEY,
  owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  data        BLOB NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE completions (
  id            INTEGER PRIMARY KEY,
  session_id    INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  performer_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start    TEXT NOT NULL,            -- Monday, YYYY-MM-DD, Europe/Oslo
  completed_at  TEXT NOT NULL DEFAULT (datetime('now')),
  photo_id      INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  UNIQUE (session_id, performer_id, week_start)
);
CREATE INDEX completions_performer ON completions(performer_id, week_start);

CREATE TABLE checkoffs (
  exercise_id   INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  performer_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start    TEXT NOT NULL,
  done_at       TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (exercise_id, performer_id, week_start)
);

CREATE TABLE level_ups (
  performer_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level         INTEGER NOT NULL,
  week_start    TEXT NOT NULL,
  streak        INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (performer_id, level)
);

CREATE TABLE reactions (
  id             INTEGER PRIMARY KEY,
  completion_id  INTEGER NOT NULL REFERENCES completions(id) ON DELETE CASCADE,
  instructor_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  comment        TEXT NOT NULL DEFAULT '',
  photo_id       INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE messages (
  id          INTEGER PRIMARY KEY,
  from_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  photo_id    INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE message_recipients (
  message_id  INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  to_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, to_id)
);

-- The inbox behind the Varsler screen. Push only says "something new";
-- the app reads the text from here.
CREATE TABLE notifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  link        TEXT NOT NULL DEFAULT '',
  photo_id    INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  read_at     TEXT
);
CREATE INDEX notifications_user ON notifications(user_id, created_at);

CREATE TABLE push_subs (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE invitations (
  id          INTEGER PRIMARY KEY,
  code_hash   TEXT NOT NULL UNIQUE,
  -- 'login' is a new-phone link for an existing person (for_user).
  role        TEXT NOT NULL CHECK (role IN ('admin', 'instructor', 'coinstructor', 'performer', 'login')),
  name        TEXT NOT NULL,
  group_id    INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  for_user    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  invited_by  INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- NULL: the first admin, made with scripts/admin-invite.mjs
  expires_at  TEXT NOT NULL,
  used_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at     TEXT,
  revoked_at  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Failed invite-code attempts per IP address, for rate limiting.
CREATE TABLE invite_attempts (
  ip          TEXT NOT NULL,
  at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX invite_attempts_ip ON invite_attempts(ip, at);
