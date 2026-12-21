-- The 31 January 2027 deletion (#20; spec: Design > Data retention). The job
-- writes the totals and copies the Mailing List here, then deletes every
-- record about a Guest, Plus-One, Sweat Pass holder or partner.

-- Everyone on the Mailing List, one row per person (matched by phone), with
-- only what Terms and Privacy says is kept: name, phone, email, and when and
-- how they joined.
CREATE TABLE mailing_list (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- As it was given; a Plus-One may have given none.
  phone TEXT,
  email TEXT,
  -- 'online' or 'assisted' for a Guest, 'ticket_page' for a Plus-One, 'sweat_pass' for a Sweat Pass.
  source TEXT NOT NULL CHECK (source IN ('online', 'assisted', 'ticket_page', 'sweat_pass')),
  joined_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX mailing_list_phone ON mailing_list(phone) WHERE phone IS NOT NULL;

-- One row, written in the same batch as the deletion: what Fit Africa Fest
-- 2026 sold, took and checked in, with nothing that points to a person.
-- Its row is also the sign that the deletion has run.
CREATE TABLE totals (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- Paid Registrations: one Guest each.
  guests INTEGER NOT NULL,
  plus_ones INTEGER NOT NULL,
  places_online INTEGER NOT NULL,
  places_assisted INTEGER NOT NULL,
  sweat_passes INTEGER NOT NULL,
  -- Sweat Passes that became Tickets.
  sweat_upgraded INTEGER NOT NULL,
  -- Paid Registrations with a room.
  rooms INTEGER NOT NULL,
  -- Online Takings: what Paystack verified, the fee the Guest paid included.
  online_kobo INTEGER NOT NULL,
  -- What Paystack kept, out of online_kobo.
  paystack_fees_kobo INTEGER NOT NULL,
  -- Online payments refunded, out of online_kobo.
  refunds_kobo INTEGER NOT NULL,
  -- Paid Assisted Sales, by how the Rep was paid.
  cash_kobo INTEGER NOT NULL,
  transfer_kobo INTEGER NOT NULL,
  checkins_sweat INTEGER NOT NULL,
  checkins_rave INTEGER NOT NULL,
  conflicts INTEGER NOT NULL,
  deleted_at INTEGER NOT NULL
);
