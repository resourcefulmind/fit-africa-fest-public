-- Registrations and Tickets (spec: Design > Data (D1) > registrations, tickets).
-- Money is integer kobo. Instants are integer epoch milliseconds (UTC).
--
-- Places taken = 1 + has_plus_one for every `paid` Registration, plus the same
-- for every `held` one whose hold_expires_at is still in the future. `expired`
-- and `needs_refund` take no Places. The capacity check lives in the INSERT
-- that creates the Registration (src/lib/sales/places.ts), never in a
-- read-then-write.

CREATE TABLE registrations (
  -- crypto.randomUUID(), made in JS so a batch needs no read-back.
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('held', 'paid', 'expired', 'needs_refund')),
  channel TEXT NOT NULL CHECK (channel IN ('online', 'assisted')),
  -- The Rep who made an Assisted Sale and owes its money until a Handover.
  rep_id INTEGER REFERENCES staff(id),
  guest_name TEXT NOT NULL CHECK (length(trim(guest_name)) > 0),
  -- International digits without '+', e.g. 2348031234567.
  guest_phone TEXT NOT NULL CHECK (guest_phone GLOB '[1-9]*' AND guest_phone NOT GLOB '*[^0-9]*' AND length(guest_phone) BETWEEN 8 AND 15),
  guest_email TEXT,
  has_plus_one INTEGER NOT NULL DEFAULT 0 CHECK (has_plus_one IN (0, 1)),
  has_room INTEGER NOT NULL DEFAULT 0 CHECK (has_room IN (0, 1)),
  -- The price owed when the Registration was made, read from settings in the same statement.
  amount_due INTEGER NOT NULL CHECK (amount_due >= 0),
  -- Assisted Sales: how the Guest paid the Rep, and anything the Rep noted.
  payment_method TEXT CHECK (payment_method IN ('cash', 'transfer')),
  payment_note TEXT,
  -- Online Registrations: the reference of the latest Paystack attempt
  -- (one per attempt, never the bare Registration id) and how many attempts
  -- there have been. UNIQUE must be declared here: SQLite cannot add a
  -- UNIQUE column later.
  paystack_reference TEXT UNIQUE,
  payment_attempts INTEGER NOT NULL DEFAULT 0,
  hold_expires_at INTEGER,
  paid_at INTEGER,
  -- The Guest's own Mailing List answer; a Plus-One's lives on their Ticket.
  mailing_list INTEGER NOT NULL DEFAULT 0 CHECK (mailing_list IN (0, 1)),
  mailing_list_at INTEGER,
  mailing_list_source TEXT CHECK (mailing_list_source IN ('online', 'assisted')),
  created_at INTEGER NOT NULL,
  CHECK (channel <> 'assisted' OR (rep_id IS NOT NULL AND payment_method IS NOT NULL)),
  CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  CHECK (status <> 'paid' OR paid_at IS NOT NULL),
  CHECK (mailing_list = 0 OR (mailing_list_at IS NOT NULL AND mailing_list_source IS NOT NULL))
);
-- Every capacity check filters on status and hold expiry; keeps rows_read low.
CREATE INDEX registrations_status_hold ON registrations(status, hold_expires_at);
-- A Rep's own sales and balance.
CREATE INDEX registrations_rep ON registrations(rep_id) WHERE rep_id IS NOT NULL;

-- One row per person allowed in: the Guest, and a Plus-One if named.
CREATE TABLE tickets (
  -- crypto.randomUUID().
  id TEXT PRIMARY KEY,
  registration_id TEXT NOT NULL REFERENCES registrations(id),
  kind TEXT NOT NULL CHECK (kind IN ('guest', 'plus_one')),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone TEXT,
  email TEXT,
  -- 128 random bits, RFC 4648 base32 without padding: 26 characters A-Z2-7.
  -- The Ticket page is /t/<code> and the QR encodes that URL.
  code TEXT NOT NULL UNIQUE CHECK (length(code) = 26 AND code NOT GLOB '*[^A-Z2-7]*'),
  -- A Plus-One's own Mailing List answer, given on their Ticket page.
  mailing_list INTEGER NOT NULL DEFAULT 0 CHECK (mailing_list IN (0, 1)),
  mailing_list_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (registration_id, kind)
);
