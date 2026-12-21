-- A paid Registration an Admin cancels because the Guest asked for their
-- money back (spec: Decisions > Changes). `cancelled` takes no Places and no
-- room, its Tickets stop working, and an online payment it holds goes on the
-- Refunds list; the money itself is returned by hand. Instants are integer
-- epoch milliseconds (UTC).
--
-- SQLite cannot change a CHECK in place, so `registrations` is rebuilt with
-- the same columns, rows and ids plus the three below. `tickets`, `payments`
-- and `payment_attempts` reference it by name, so it keeps its name: its rows
-- are copied aside, the table is dropped and created again, and the rows go
-- back in. Foreign keys are checked at the end of the migration, by which time
-- every Ticket and payment has its Registration again. (Renaming a new table
-- into place instead leaves SQLite counting the drop as broken references.)
PRAGMA defer_foreign_keys = true;

CREATE TABLE registrations_copy AS SELECT * FROM registrations;
DROP TABLE registrations;

CREATE TABLE registrations (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('held', 'paid', 'expired', 'needs_refund', 'cancelled')),
  channel TEXT NOT NULL CHECK (channel IN ('online', 'assisted')),
  rep_id INTEGER REFERENCES staff(id),
  guest_name TEXT NOT NULL CHECK (length(trim(guest_name)) > 0),
  guest_phone TEXT NOT NULL CHECK (guest_phone GLOB '[1-9]*' AND guest_phone NOT GLOB '*[^0-9]*' AND length(guest_phone) BETWEEN 8 AND 15),
  guest_email TEXT,
  has_plus_one INTEGER NOT NULL DEFAULT 0 CHECK (has_plus_one IN (0, 1)),
  has_room INTEGER NOT NULL DEFAULT 0 CHECK (has_room IN (0, 1)),
  amount_due INTEGER NOT NULL CHECK (amount_due >= 0),
  payment_method TEXT CHECK (payment_method IN ('cash', 'transfer')),
  payment_note TEXT,
  paystack_reference TEXT UNIQUE,
  payment_attempts INTEGER NOT NULL DEFAULT 0,
  hold_expires_at INTEGER,
  paid_at INTEGER,
  mailing_list INTEGER NOT NULL DEFAULT 0 CHECK (mailing_list IN (0, 1)),
  mailing_list_at INTEGER,
  mailing_list_source TEXT CHECK (mailing_list_source IN ('online', 'assisted')),
  created_at INTEGER NOT NULL,
  plus_one_name TEXT,
  plus_one_phone TEXT,
  plus_one_email TEXT,
  room_reference TEXT,
  -- When an Admin cancelled it, who, and what they wrote (e.g. "Asked on
  -- WhatsApp, 3 Nov"). The note may name people: the 31 January 2027
  -- retention job should clear it.
  cancelled_at INTEGER,
  cancelled_by INTEGER REFERENCES staff(id),
  cancel_note TEXT,
  CHECK (channel <> 'assisted' OR (rep_id IS NOT NULL AND payment_method IS NOT NULL)),
  CHECK (status <> 'held' OR hold_expires_at IS NOT NULL),
  CHECK (status <> 'paid' OR paid_at IS NOT NULL),
  -- Only a paid Registration can be cancelled, so it keeps when it was paid.
  CHECK (status <> 'cancelled' OR (paid_at IS NOT NULL AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)),
  CHECK (mailing_list = 0 OR (mailing_list_at IS NOT NULL AND mailing_list_source IS NOT NULL))
);
INSERT INTO registrations
  (id, status, channel, rep_id, guest_name, guest_phone, guest_email, has_plus_one, has_room, amount_due,
   payment_method, payment_note, paystack_reference, payment_attempts, hold_expires_at, paid_at,
   mailing_list, mailing_list_at, mailing_list_source, created_at,
   plus_one_name, plus_one_phone, plus_one_email, room_reference)
  SELECT id, status, channel, rep_id, guest_name, guest_phone, guest_email, has_plus_one, has_room, amount_due,
         payment_method, payment_note, paystack_reference, payment_attempts, hold_expires_at, paid_at,
         mailing_list, mailing_list_at, mailing_list_source, created_at,
         plus_one_name, plus_one_phone, plus_one_email, room_reference
    FROM registrations_copy;
DROP TABLE registrations_copy;
CREATE INDEX registrations_status_hold ON registrations(status, hold_expires_at);
CREATE INDEX registrations_rep ON registrations(rep_id) WHERE rep_id IS NOT NULL;
