-- Partner enquiries an Admin has dealt with (#25, Admin dashboard): "new" on
-- the dashboard means not handled yet. Instants are integer epoch milliseconds (UTC).

-- When an Admin marked the enquiry handled, and who. Both NULL until then;
-- set once, by one UPDATE that also checks the Admin (src/lib/partners/enquiries.ts).
ALTER TABLE partner_enquiries ADD COLUMN handled_at INTEGER;
ALTER TABLE partner_enquiries ADD COLUMN handled_by INTEGER REFERENCES staff(id);
CREATE INDEX partner_enquiries_not_handled ON partner_enquiries(created_at) WHERE handled_at IS NULL;

-- Marking an enquiry handled is audited with the enquiry as its subject, so
-- `audit_log.subject_type` gains 'enquiry'. SQLite cannot change a CHECK in
-- place: the table is rebuilt with the same columns, rows and ids (nothing
-- references audit_log, so the rebuild touches no other table).
CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  -- The staff member who made the change; NULL for the system (the Paystack
  -- webhook, a cron job, a bootstrap Admin added at sign-in).
  actor_id INTEGER REFERENCES staff(id),
  -- '<thing>.<past-tense verb>', e.g. 'sale.recorded', 'handover.recorded'.
  action TEXT NOT NULL CHECK (action GLOB '[a-z]*.[a-z]*'),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('registration', 'ticket', 'handover', 'setting', 'staff', 'enquiry')),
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
