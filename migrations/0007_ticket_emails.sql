-- Ticket emails through the outbox (spec: Design > Tickets and delivery).
-- Issuing a Ticket queues one `pending` email row per Ticket with an address;
-- the minute cron drains them. Rows are looked up by Ticket (the queue guard,
-- resends, the last email's status), so index ticket_id. provider_id keeps
-- Resend's email id, so a missing email can be found in the Resend dashboard.
ALTER TABLE outbox ADD COLUMN provider_id TEXT;
CREATE INDEX outbox_ticket ON outbox(ticket_id) WHERE ticket_id IS NOT NULL;
