-- Partner enquiries and the public-site settings Admins edit
-- (spec: Decisions > Partner enquiries; Design > Public site, Data (D1)).
-- Instants are integer epoch milliseconds (UTC).

-- One row per enquiry from the Partners page. It is stored before any email
-- is tried, so an email that fails never loses it; the email_* columns say
-- what happened to the email.
--   pending   stored, email not tried yet
--   sending   an attempt is under way (claimed with email_attempted_at)
--   sent      every address took it (emailed_at set)
--   failed    Cloudflare refused at least one address (email_error says which)
--   not-sent  no addresses were set when it arrived
CREATE TABLE partner_enquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  email TEXT NOT NULL CHECK (email LIKE '%_@_%'),
  phone TEXT,
  organisation TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('sponsor', 'vendor', 'other')),
  message TEXT NOT NULL CHECK (length(trim(message)) > 0),
  created_at INTEGER NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (email_status IN ('pending', 'sending', 'sent', 'failed', 'not-sent')),
  email_attempted_at INTEGER,
  emailed_at INTEGER,
  email_error TEXT
);
CREATE INDEX partner_enquiries_created ON partner_enquiries(created_at);

-- One row of settings for the public pages, apart from the event-wide
-- `settings` table that sales read.
--   enquiry_recipients  JSON array of the addresses Partner enquiries are
--                       emailed to; each must be a verified destination in
--                       Cloudflare Email Routing (docs/deploy.md).
--   directions          how to get to the venue, shown on Stay; NULL until written.
--   early_checkin       the hotel's early check-in offer, shown on Stay only
--                       once confirmed; NULL until then.
CREATE TABLE site_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enquiry_recipients TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(enquiry_recipients) AND json_type(enquiry_recipients) = 'array'),
  directions TEXT,
  early_checkin TEXT,
  updated_at INTEGER
);
INSERT INTO site_settings (id) VALUES (1);
