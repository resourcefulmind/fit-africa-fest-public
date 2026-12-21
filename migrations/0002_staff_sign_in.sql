-- Staff, sign-in links, sessions and the message outbox
-- (spec: Design > Data (D1) > staff, sessions, outbox).
-- Instants are integer epoch milliseconds (UTC). No staff rows are seeded:
-- the first Admins come from the BOOTSTRAP_ADMIN_EMAILS secret at sign-in.

-- The staff allowlist. Removing someone sets active = 0 rather than deleting
-- the row, so audit records keep their author and a bootstrap Admin who was
-- removed is not added back.
CREATE TABLE staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(trim(email)) AND email LIKE '%_@_%'),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  role TEXT NOT NULL CHECK (role IN ('admin', 'rep', 'door')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL
);

-- One row per sign-in link. Only the SHA-256 of the token is stored.
CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX login_tokens_staff_created ON login_tokens(staff_id, created_at);
CREATE INDEX login_tokens_created ON login_tokens(created_at);

-- Signed-in sessions. Only the SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_staff ON sessions(staff_id);

-- Every email and WhatsApp message, sent at once (sign-in links) or drained
-- by the minute cron (Tickets). Today's Resend quota is counted from the
-- email rows with sent_at in the current UTC day, so sign-in links and Ticket
-- emails share one counter. ticket_id has no foreign key until `tickets` exists.
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  ticket_id TEXT,
  staff_id INTEGER REFERENCES staff(id),
  template TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  send_after INTEGER NOT NULL,
  sent_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX outbox_channel_sent ON outbox(channel, sent_at);
CREATE INDEX outbox_status_send_after ON outbox(status, send_after);
