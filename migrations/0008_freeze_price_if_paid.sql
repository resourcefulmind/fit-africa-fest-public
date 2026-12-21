-- The price freezes with the first paid Registration (spec: Decisions > Price).
-- From here on the batch that makes a Registration paid sets the flag
-- (src/lib/settings.ts, freezePriceAfterPaid). This catches up a database that
-- already holds paid Registrations from before that, so the flag alone decides.
UPDATE settings SET price_frozen = 1
 WHERE id = 1 AND EXISTS (SELECT 1 FROM registrations WHERE status = 'paid');
