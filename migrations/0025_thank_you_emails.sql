-- Thank-you Emails (docs/specs/thank-you-emails.md): one email per address
-- after the festival. A row is written when an Admin presses Send to everyone,
-- with the values the email is sent with, so the address is the key that stops
-- a second email and the table is the record of who was thanked. A skipped
-- address gets a row and no email. Instants are integer epoch milliseconds (UTC).
CREATE TABLE thank_you_emails (
  email TEXT PRIMARY KEY CHECK (email = lower(trim(email)) AND length(email) BETWEEN 3 AND 254),
  version TEXT NOT NULL CHECK (version IN ('A', 'B', 'C')),
  audience TEXT NOT NULL CHECK (audience IN ('adult', 'child', 'ticket')),
  name TEXT NOT NULL,
  -- First names of children who Arrived with the adult, as a JSON array.
  children TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(children) AND json_type(children) = 'array'),
  also_rave INTEGER NOT NULL CHECK (also_rave IN (0, 1)),
  gate_at INTEGER,
  morning_place INTEGER,
  signed_up_at INTEGER,
  mailing_list INTEGER NOT NULL CHECK (mailing_list IN (0, 1)),
  drive_link TEXT NOT NULL CHECK (drive_link GLOB 'https://drive.google.com/*'),
  skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
  queued_by INTEGER NOT NULL REFERENCES staff(id),
  queued_at INTEGER NOT NULL
);

-- A Thank-you Email rides the outbox like a Ticket's, after every other email.
ALTER TABLE outbox ADD COLUMN thank_you_email TEXT REFERENCES thank_you_emails(email);
CREATE INDEX outbox_thank_you ON outbox(thank_you_email) WHERE thank_you_email IS NOT NULL;
