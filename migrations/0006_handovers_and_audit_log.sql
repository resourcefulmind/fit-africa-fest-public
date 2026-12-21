-- Handovers and the audit log (spec: Design > Data (D1) > handovers, audit_log).
-- Money is integer kobo. Instants are integer epoch milliseconds (UTC).
--
-- A Rep's balance is the amount_due of their paid Assisted Sales minus the
-- amount_kobo of their Handovers (src/lib/handovers.ts). Money a Guest paid
-- straight to the finance lead is recorded as a Handover with a note saying so.

CREATE TABLE handovers (
  -- crypto.randomUUID(), made when the Admin's form is shown, so a double
  -- tap records one Handover, not two.
  id TEXT PRIMARY KEY,
  -- The Rep (or Admin who sold) whose balance this reduces.
  rep_id INTEGER NOT NULL REFERENCES staff(id),
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  note TEXT NOT NULL CHECK (length(trim(note)) BETWEEN 1 AND 200),
  -- The Admin who recorded it.
  recorded_by INTEGER NOT NULL REFERENCES staff(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX handovers_rep ON handovers(rep_id);

-- Who changed which Ticket, Registration, Handover, setting or staff member,
-- and when. Rows are only ever inserted, in the same batch as the change they
-- describe (src/lib/audit.ts), so a refused change leaves no row.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  -- The staff member who made the change; NULL for the system (the Paystack
  -- webhook, a cron job, a bootstrap Admin added at sign-in).
  actor_id INTEGER REFERENCES staff(id),
  -- '<thing>.<past-tense verb>', e.g. 'sale.recorded', 'handover.recorded'.
  action TEXT NOT NULL CHECK (action GLOB '[a-z]*.[a-z]*'),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('registration', 'ticket', 'handover', 'setting', 'staff')),
  subject_id TEXT NOT NULL,
  -- JSON object with what changed. Keep personal data out where possible:
  -- the 31 January 2027 retention job must scrub any it holds.
  detail TEXT CHECK (detail IS NULL OR json_valid(detail))
);
CREATE INDEX audit_log_at ON audit_log(at);
CREATE INDEX audit_log_subject ON audit_log(subject_type, subject_id);
