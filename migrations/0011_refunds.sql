-- Refunds an Admin makes by hand (spec: Decisions > Late payment; Design >
-- Reps, Admins and money > `needs_refund` list).
-- A payment needs refunding when it did not buy the Tickets: it arrived after
-- the Hold ended and the Places were gone (`needs_refund`), or it was a second
-- payment for a Registration already paid. The refund itself happens in the
-- Paystack dashboard; these columns record that an Admin says it is done.
-- Instants are integer epoch milliseconds (UTC).

ALTER TABLE payments ADD COLUMN refunded_at INTEGER;
ALTER TABLE payments ADD COLUMN refunded_by INTEGER REFERENCES staff(id);
-- What the Admin wrote, e.g. "Refunded from the Paystack dashboard on 21 Nov".
-- May name people: the 31 January 2027 retention job should clear it.
ALTER TABLE payments ADD COLUMN refund_note TEXT;
