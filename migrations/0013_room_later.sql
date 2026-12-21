-- Adding a room later (spec: Design > Payment confirmation, room added later;
-- Decisions > Accommodation): a room paid for after the Registration, by a
-- Paystack link an Admin or the selling Rep makes, or as an Assisted Sale.
-- Instants are integer epoch milliseconds (UTC).

-- What a Paystack attempt pays for: the whole Registration (`ticket`, as in
-- #8) or one room added to a paid Registration (`room`). A room attempt's
-- `amount_kobo` is the room price when the link was made, which is what
-- Paystack must have taken.
ALTER TABLE payment_attempts ADD COLUMN purpose TEXT NOT NULL DEFAULT 'ticket' CHECK (purpose IN ('ticket', 'room'));
-- The staff member who made a room link (NULL for a Guest's own checkout).
ALTER TABLE payment_attempts ADD COLUMN created_by INTEGER REFERENCES staff(id);

-- The room payment that attached this Registration's room, set in the same
-- statement as `has_room = 1`. A room payment that is not this one (the room
-- had gone, or the Room Cut-off had passed) is on the refund list.
ALTER TABLE registrations ADD COLUMN room_reference TEXT;

-- The room payment link an outbox email carries (template `room_link`).
ALTER TABLE outbox ADD COLUMN payment_reference TEXT REFERENCES payment_attempts(reference);
