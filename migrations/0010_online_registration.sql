-- Online Registration and Paystack (spec: Design > Registration and Holds,
-- Payment confirmation; Data (D1) > payments).
-- Money is integer kobo. Instants are integer epoch milliseconds (UTC).

-- The Plus-One a Guest names online, kept on the Registration while it is
-- held: their Ticket is issued only once the payment is verified, from these.
-- Personal data: the 31 January 2027 retention job must clear them too.
ALTER TABLE registrations ADD COLUMN plus_one_name TEXT;
ALTER TABLE registrations ADD COLUMN plus_one_phone TEXT;
ALTER TABLE registrations ADD COLUMN plus_one_email TEXT;

-- One row per Paystack transaction we initialise. Paystack accepts a
-- reference once per integration, so every attempt gets its own
-- (`ffa-<registration id>-<attempt>`), and the Registration is found from
-- here, never by parsing the reference.
CREATE TABLE payment_attempts (
  reference TEXT PRIMARY KEY,
  registration_id TEXT NOT NULL REFERENCES registrations(id),
  attempt INTEGER NOT NULL CHECK (attempt > 0),
  -- The Registration's amount due when the attempt began.
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  -- Paystack Checkout for this attempt, once initialised.
  authorization_url TEXT,
  -- When our server last asked Paystack's verify API about it, so the
  -- confirmation page's polling cannot call Paystack on every poll.
  checked_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (registration_id, attempt)
);

-- One row per payment Paystack's verify API confirmed. The UNIQUE reference
-- is what makes a replayed webhook a no-op.
CREATE TABLE payments (
  reference TEXT PRIMARY KEY REFERENCES payment_attempts(reference),
  registration_id TEXT NOT NULL REFERENCES registrations(id),
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  currency TEXT NOT NULL,
  -- card, bank_transfer, ussd, ...
  channel TEXT,
  -- Paystack's transaction id, an unsigned 64-bit number kept as text.
  paystack_id TEXT,
  fees_kobo INTEGER,
  verified_at INTEGER NOT NULL,
  -- The verify response's `data` as Paystack sent it. It names the customer's
  -- email, so the retention job must scrub it.
  raw TEXT NOT NULL CHECK (json_valid(raw))
);
CREATE INDEX payments_registration ON payments(registration_id);
