-- Committee Guests (docs/specs/committee-guests.md, ADR 0008): Guest Tickets
-- an Admin issues free for an Organising Committee member's guests. Each is a
-- ₦0 assisted Registration under the issuing Admin, marked by its Committee
-- Issue and kept out of every money figure and Assisted Sale count. Instants
-- are integer epoch milliseconds (UTC).

-- One press of the issue button: whose guests, and how many.
CREATE TABLE committee_issues (
  -- crypto.randomUUID(), made when the form was shown, so a second press issues nothing.
  id TEXT PRIMARY KEY,
  member_name TEXT NOT NULL CHECK (length(trim(member_name)) BETWEEN 1 AND 60),
  -- As `normalisePhone` writes it, the same as `registrations.guest_phone`.
  member_phone TEXT NOT NULL CHECK (member_phone GLOB '[1-9]*' AND member_phone NOT GLOB '*[^0-9]*' AND length(member_phone) BETWEEN 8 AND 15),
  member_email TEXT,
  guests INTEGER NOT NULL CHECK (guests BETWEEN 1 AND 10),
  -- 0 until the batch that wrote this row has inserted its Registrations, so a replay inserts none.
  filled INTEGER NOT NULL DEFAULT 0 CHECK (filled IN (0, 1)),
  issued_by INTEGER NOT NULL REFERENCES staff(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX committee_issues_member ON committee_issues(member_phone);

-- The Committee Issue a Registration came from; NULL for every sold Registration.
ALTER TABLE registrations ADD COLUMN committee_issue_id TEXT REFERENCES committee_issues(id);
CREATE INDEX registrations_committee ON registrations(committee_issue_id) WHERE committee_issue_id IS NOT NULL;

-- Committee Guests issued and not cancelled, written by the 31 January 2027 deletion.
ALTER TABLE totals ADD COLUMN committee_guests INTEGER;
