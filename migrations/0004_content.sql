-- Content Admins edit without a deploy: Sponsors, Programme items and FAQ
-- entries (spec: Decisions > Content editing; Design > Data (D1)).
-- Instants are integer epoch milliseconds (UTC). `position` orders each list;
-- Admins change it with Move up and Move down. Nothing is seeded: every fact
-- on the public pages comes from these tables or `settings`.

-- A Sponsor's logo lives in the MEDIA KV namespace under `logo_key`, with its
-- content type in the KV metadata; NULL means the name is shown instead.
CREATE TABLE sponsors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  website TEXT,
  logo_key TEXT UNIQUE,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX sponsors_position ON sponsors(position);

-- One row of the day's timetable. `starts_at` and `ends_at` are instants on
-- 5 December (entered as Lagos time); while the time is unknown `label`
-- (for example "Morning") shows in its place. The earliest `starts_at` is
-- the countdown target.
CREATE TABLE programme_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT,
  label TEXT,
  starts_at INTEGER,
  ends_at INTEGER CHECK (ends_at IS NULL OR (starts_at IS NOT NULL AND ends_at > starts_at)),
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX programme_items_position ON programme_items(position);

-- Home shows the first five by position; the FAQ page shows them all.
CREATE TABLE faqs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL CHECK (length(trim(question)) > 0),
  answer TEXT NOT NULL CHECK (length(trim(answer)) > 0),
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX faqs_position ON faqs(position);
