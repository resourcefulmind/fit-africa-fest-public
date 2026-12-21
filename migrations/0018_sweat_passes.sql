-- Sweat Passes (#43; docs/specs/sweat-pass.md, ADR 0005): free entry to The
-- Sweat, the morning workout, kept apart from Tickets so no count of Places,
-- money, guests, rooms or refunds ever sees them. Instants are integer epoch
-- milliseconds (UTC).
CREATE TABLE sweat_passes (
  -- crypto.randomUUID().
  id TEXT PRIMARY KEY,
  -- 26 base32 characters like a Ticket's, never one a Ticket has: /t/<code> means one thing.
  code TEXT NOT NULL UNIQUE CHECK (length(code) = 26 AND code NOT GLOB '*[^A-Z2-7]*'),
  -- The person who comes: the child, for a minor.
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  -- The holder's, or for a minor the parent's or guardian's.
  phone TEXT NOT NULL CHECK (phone GLOB '[1-9]*' AND phone NOT GLOB '*[^0-9]*' AND length(phone) BETWEEN 8 AND 15),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  -- 1 when a parent or guardian signed up someone under 18 and said so.
  for_minor INTEGER NOT NULL DEFAULT 0 CHECK (for_minor IN (0, 1)),
  -- 'upgraded' once a paid Registration with the holder's phone replaced it with a Ticket (#44).
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'upgraded')),
  upgraded_registration_id TEXT REFERENCES registrations(id),
  upgraded_at INTEGER,
  mailing_list INTEGER NOT NULL DEFAULT 0 CHECK (mailing_list IN (0, 1)),
  mailing_list_at INTEGER,
  created_at INTEGER NOT NULL
);

-- One adult pass per phone and per email; a guardian's phone and email may
-- carry several children, one per name.
CREATE UNIQUE INDEX sweat_adult_phone ON sweat_passes(phone) WHERE for_minor = 0;
CREATE UNIQUE INDEX sweat_adult_email ON sweat_passes(email) WHERE for_minor = 0;
CREATE UNIQUE INDEX sweat_minor_name ON sweat_passes(phone, name COLLATE NOCASE) WHERE for_minor = 1;

-- A Sweat Pass's email and WhatsApp message ride the same outbox as Tickets', after them.
ALTER TABLE outbox ADD COLUMN sweat_pass_id TEXT REFERENCES sweat_passes(id);
CREATE INDEX outbox_sweat_pass ON outbox(sweat_pass_id) WHERE sweat_pass_id IS NOT NULL;
