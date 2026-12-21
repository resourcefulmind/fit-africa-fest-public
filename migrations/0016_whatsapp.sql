-- Tickets by WhatsApp through Meta's Cloud API (#16; spec: Decisions >
-- Ticket delivery, WhatsApp cost, WhatsApp replies; Design > Tickets and
-- delivery). WhatsApp rows share the outbox with email (`channel =
-- 'whatsapp'`, template 'ticket'); the drain picks the Guest's or the
-- Plus-One's Meta template from the Ticket's kind at send time, and sends to
-- the phone the Ticket holds then. Instants are integer epoch milliseconds (UTC).

-- What Meta last reported for a sent message, by its `wamid` in
-- `outbox.provider_id`: 'sent', 'delivered', 'read' or 'failed'. Receipts can
-- arrive out of order, so a later state never goes back to an earlier one.
ALTER TABLE outbox ADD COLUMN receipt TEXT CHECK (receipt IN ('sent', 'delivered', 'read', 'failed'));
ALTER TABLE outbox ADD COLUMN receipt_at INTEGER;
CREATE INDEX outbox_provider ON outbox(provider_id) WHERE provider_id IS NOT NULL;

-- Each number that has written to the ticket number, and when it got the one
-- automatic reply. Personal data: the 31 January 2027 retention job clears it.
CREATE TABLE whatsapp_replies (
  phone TEXT PRIMARY KEY CHECK (phone GLOB '[1-9]*' AND phone NOT GLOB '*[^0-9]*'),
  replied_at INTEGER NOT NULL
);

-- Who the automatic reply names for help, set in Admin settings. Until the
-- phone is set the reply points to the help email address only.
ALTER TABLE site_settings ADD COLUMN whatsapp_help_name TEXT;
ALTER TABLE site_settings ADD COLUMN whatsapp_help_phone TEXT
  CHECK (whatsapp_help_phone IS NULL OR (whatsapp_help_phone GLOB '[1-9]*' AND whatsapp_help_phone NOT GLOB '*[^0-9]*'));

-- The backlog (spec: launch does not wait for Meta approval): every paid
-- Ticket with a phone gets its WhatsApp message once Meta approves the
-- templates, Assisted Sales included, oldest first.
INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
  SELECT 'whatsapp', t.id, 'ticket', 'pending', 0, t.created_at, t.created_at
    FROM tickets t JOIN registrations r ON r.id = t.registration_id
   WHERE r.status = 'paid' AND t.phone IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.ticket_id = t.id AND o.channel = 'whatsapp')
   ORDER BY t.created_at;
