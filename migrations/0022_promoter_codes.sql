-- Promoter Codes (docs/specs/promoter-codes.md, ADR 0006): a Promoter sells
-- Fit Africa Fest to its own people, whose Registrations take a set
-- percentage off the Ticket price, up to a limit of Registrations. Instants
-- are integer epoch milliseconds (UTC).
CREATE TABLE promoters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  -- Made from the name: capitals and digits, matched in any case by storing it upper-case.
  code TEXT NOT NULL UNIQUE CHECK (length(code) BETWEEN 2 AND 12 AND code NOT GLOB '*[^A-Z0-9]*'),
  -- Whole percent off the Ticket price; capped at 50 until the committee sets a floor.
  percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 50),
  -- How many Registrations the code can discount, with or without a Plus-One.
  max_registrations INTEGER NOT NULL CHECK (max_registrations >= 1),
  -- The code stops working at this instant; a Hold made before keeps its price.
  ends_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  -- Cleared by the 31 January 2027 deletion; the name and totals stay.
  contact_name TEXT CHECK (contact_name IS NULL OR length(contact_name) <= 100),
  contact_phone TEXT CHECK (contact_phone IS NULL OR (contact_phone GLOB '[1-9]*' AND contact_phone NOT GLOB '*[^0-9]*' AND length(contact_phone) BETWEEN 8 AND 15)),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  -- The private link's token, /promoter/<view_token>: totals only. A new one stops the old link.
  view_token TEXT NOT NULL UNIQUE CHECK (length(view_token) >= 32),
  created_at INTEGER NOT NULL,
  -- Written only by the 31 January 2027 deletion, from the Registrations and
  -- Sweat Passes it then deletes. NULL until then.
  final_registrations INTEGER,
  final_people INTEGER,
  final_kobo INTEGER,
  final_discount_kobo INTEGER,
  final_sweat_passes INTEGER
);

-- The Promoter whose code a Registration used, and what it took off. NULL and
-- 0 without a code; `amount_due` is already the discounted amount, so every
-- reader of money stays as it was.
ALTER TABLE registrations ADD COLUMN promoter_id INTEGER REFERENCES promoters(id);
ALTER TABLE registrations ADD COLUMN discount_kobo INTEGER NOT NULL DEFAULT 0 CHECK (discount_kobo >= 0);
-- What the Ticket itself cost when the Registration was made: the price less
-- any discount, never the room. NULL on Registrations made before this
-- migration. The report and "Paid ₦45,000 with code EKORUN" read it, since the
-- price can still change while a Hold waits for payment.
ALTER TABLE registrations ADD COLUMN ticket_kobo INTEGER CHECK (ticket_kobo IS NULL OR ticket_kobo >= 0);
CREATE INDEX registrations_promoter ON registrations(promoter_id, status) WHERE promoter_id IS NOT NULL;

-- The Promoter whose link a free Sweat Pass came through: no limit, no commission.
ALTER TABLE sweat_passes ADD COLUMN promoter_id INTEGER REFERENCES promoters(id);
CREATE INDEX sweat_passes_promoter ON sweat_passes(promoter_id) WHERE promoter_id IS NOT NULL;

-- Creating and changing Promoters is audited with the Promoter as its subject,
-- so `audit_log.subject_type` gains 'promoter'. Rebuilt as in 0014, with the
-- same columns, rows and ids.
CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  -- The staff member who made the change; NULL for the system (the Paystack
  -- webhook, a cron job, a bootstrap Admin added at sign-in).
  actor_id INTEGER REFERENCES staff(id),
  -- '<thing>.<past-tense verb>', e.g. 'sale.recorded', 'handover.recorded'.
  action TEXT NOT NULL CHECK (action GLOB '[a-z]*.[a-z]*'),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('registration', 'ticket', 'handover', 'setting', 'staff', 'enquiry', 'promoter')),
  subject_id TEXT NOT NULL,
  -- JSON object with what changed. Keep personal data out where possible:
  -- the 31 January 2027 retention job must scrub any it holds.
  detail TEXT CHECK (detail IS NULL OR json_valid(detail))
);
INSERT INTO audit_log_new (id, at, actor_id, action, subject_type, subject_id, detail)
  SELECT id, at, actor_id, action, subject_type, subject_id, detail FROM audit_log;
DROP TABLE audit_log;
ALTER TABLE audit_log_new RENAME TO audit_log;
CREATE INDEX audit_log_at ON audit_log(at);
CREATE INDEX audit_log_subject ON audit_log(subject_type, subject_id);
