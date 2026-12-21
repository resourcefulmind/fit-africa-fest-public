-- The Guest pays Paystack's fee on top of an online payment (spec: Decisions >
-- Paystack fee). From here on `payment_attempts.amount_kobo` is what Paystack
-- is asked to charge, fee included, and the payment check compares Paystack's
-- amount with it. Money is integer kobo.

-- The part of `amount_kobo` that is Paystack's fee; 0 on attempts made before.
ALTER TABLE payment_attempts ADD COLUMN fee_kobo INTEGER NOT NULL DEFAULT 0 CHECK (fee_kobo >= 0);
