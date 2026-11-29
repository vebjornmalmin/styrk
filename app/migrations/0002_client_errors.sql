-- What went wrong on people's phones when a passkey prompt failed, so we can
-- see which browser it was. Capped at the newest 200 rows.
CREATE TABLE client_errors (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  place TEXT NOT NULL,
  name TEXT,
  message TEXT,
  ua TEXT,
  ms INTEGER
);
