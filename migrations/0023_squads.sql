-- Squads (docs/specs/squads.md, ADR 0007): five Guests registered and paid
-- for together by their Squad Lead at the Squad price, each a Registration
-- worth a Squad share, none with a Plus-One. Money is integer kobo. Instants
-- are integer epoch milliseconds (UTC).

-- Squads are offered from an Admin's switch until `squads_end_at`; a Squad
-- already started can still be paid. The Squad price is whole naira divisible
-- by 5, so the Squad share is whole naira, and at most five Tickets' worth.
-- It is fixed once a Squad is paid (`squad_price_frozen`), as ADR 0006 fixes
-- the Ticket price.
-- squads_end_at: 2026-12-02T23:59:00+01:00, Wednesday 2 December 23:59 in Lagos.
ALTER TABLE settings ADD COLUMN squad_price_kobo INTEGER NOT NULL DEFAULT 20000000
  CHECK (squad_price_kobo > 0 AND squad_price_kobo % 500 = 0 AND squad_price_kobo <= 5 * price_kobo);
ALTER TABLE settings ADD COLUMN squads_on INTEGER NOT NULL DEFAULT 0 CHECK (squads_on IN (0, 1));
ALTER TABLE settings ADD COLUMN squads_end_at INTEGER NOT NULL DEFAULT 1796252340000;
ALTER TABLE settings ADD COLUMN squad_price_frozen INTEGER NOT NULL DEFAULT 0 CHECK (squad_price_frozen IN (0, 1));

-- A Squad: its name, unique in any case among Squads that are paid or still
-- inside their 30 minutes (so `name_key` is not UNIQUE: a name frees when its
-- Hold expires), and the Squad Lead whose Registration carries the payment.
CREATE TABLE squads (
  -- crypto.randomUUID(), made in JS so a batch needs no read-back.
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 30),
  -- The name as compared, lower-cased in JS (`toLowerCase`) by whoever writes
  -- the name: SQLite's lower() folds only A to Z, which would miss Yoruba letters.
  name_key TEXT NOT NULL,
  -- Set in the batch that inserts the five Registrations. SET NULL breaks the
  -- cycle with `registrations.squad_id`, so Registrations, then Squads, can be
  -- deleted in that order (the 31 January deletion, the e2e reset).
  lead_registration_id TEXT REFERENCES registrations(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('online', 'assisted')),
  created_at INTEGER NOT NULL
);
CREATE INDEX squads_name_key ON squads(name_key);

-- The Squad a Registration belongs to, NULL outside one. A cancelled member's
-- Squad share is refunded by hand, and recorded here, not on the Squad's payment.
ALTER TABLE registrations ADD COLUMN squad_id TEXT REFERENCES squads(id);
ALTER TABLE registrations ADD COLUMN share_refunded_at INTEGER;
ALTER TABLE registrations ADD COLUMN share_refunded_by INTEGER REFERENCES staff(id);
ALTER TABLE registrations ADD COLUMN share_refund_note TEXT CHECK (share_refund_note IS NULL OR length(share_refund_note) <= 200);
CREATE INDEX registrations_squad ON registrations(squad_id) WHERE squad_id IS NOT NULL;

-- Squads with a paid member, written by the 31 January 2027 deletion.
ALTER TABLE totals ADD COLUMN squads INTEGER;
