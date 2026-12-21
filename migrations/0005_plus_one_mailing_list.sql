-- Where a Plus-One's own Mailing List consent was given (spec: Data >
-- Mailing List keeps consent source and time). A Plus-One opts in only from
-- their own Ticket page, so the one source is 'ticket_page'; the Guest's
-- consent and its source stay on the Registration.
--
-- The CHECK ties the three columns together: on the list means a time and a
-- source, off the list means neither, so leaving clears the record.
ALTER TABLE tickets ADD COLUMN mailing_list_source TEXT
  CHECK (
    (mailing_list = 0 AND mailing_list_at IS NULL AND mailing_list_source IS NULL)
    OR (mailing_list = 1 AND mailing_list_at IS NOT NULL AND mailing_list_source = 'ticket_page')
  );
