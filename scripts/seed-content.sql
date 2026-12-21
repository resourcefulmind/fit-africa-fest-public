-- Starter content for the FAQ and the Programme, so the public pages are not
-- empty before Admins write their own. Facts only from the spec, PRODUCT.md,
-- the Terms defaults and the Organising Committee's answers (food and drinks
-- are included, a room sleeps two). No Sponsors.
--
-- Safe to re-run: each list is filled only while it is empty, so running it
-- again, or after Admins have added, edited or removed entries, changes
-- nothing. Apply it with `wrangler d1 execute` (docs/deploy.md, "Starter
-- content"). Programme times are unknown, so every item has no time and a
-- label ending "(TBC)", which the Programme shows in the time column.
--
-- Keep each statement ending in a semicolon at the end of a line, and no
-- semicolon at the end of a line inside the text: test/worker/seed-content.test.ts
-- splits the file there.

INSERT INTO faqs (question, answer, position, created_at, updated_at)
SELECT seed.column1, seed.column2, seed.column3, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM (VALUES
    ('When and where is Fit Africa Fest?',
     'Saturday 5 December 2026 at Welcome Centre Hotels, 70 Airport Road, Orile Oshodi, Ikeja, Lagos.

Health checks and accreditation start at 6am, the workout runs from 7am to 11am, and the after party runs from 8pm to 4am. The Programme page has the details.',
     1),
    ('How much is a ticket?',
     '₦50,000. That covers you and one Plus-One, and the price is the same if you come alone. There is no early-bird price. Pay online, or pay a Rep, a committee member who sells in person.',
     2),
    ('What does my ticket include?',
     'The whole day: the morning workouts and the rave in the evening. Food and drinks are included. Vendors will also be there selling extras. Your Plus-One gets the same, on their own ticket.

A room at the hotel costs extra: see the Stay page.',
     3),
    ('Can I bring someone?',
     'Yes, one Plus-One, included in your ₦50,000. Give their name and phone number when you register (their email is optional). They get their own ticket and a blue wristband, and you get a neon one.

Forgot to add them? A Plus-One can be added until Saturday 28 November 2026, while places are left. Email hello@fitafricafest.com, or ask the Rep who sold you your ticket.',
     4),
    ('How do I pay?',
     'Online from 1 November 2026: card, bank transfer, USSD or OPay, through Paystack. Or pay a Rep in cash or by transfer, and they register you on the spot and send your ticket on WhatsApp.',
     6),
    ('Is there somewhere to stay?',
     'Yes. The Organising Committee has rooms at Welcome Centre, the venue, for the night of Saturday 5 December. A room sleeps two: you and your Plus-One. It costs extra, on top of your ticket. There is one room per booking. Rooms can run out. The Stay page has the price and the last day to book.',
     7),
    ('How do I reach a Rep?',
     'Reps are members of the Organising Committee. Ask in the WhatsApp group where you found this link, or email hello@fitafricafest.com and we will put you in touch with one.',
     8),
    ('How do I change the name on a ticket?',
     'Ask the Rep who sold you your ticket, or email hello@fitafricafest.com, by Saturday 28 November 2026. After that, tickets are final.',
     9),
    ('What should I bring?',
     'Your ticket on your phone (a screenshot works if there is no signal), photo ID, kit you can train in, and something for the evening.',
     10),
    ('I cannot find my ticket. What now?',
     'Your ticket is a link that keeps working, so look for the email or WhatsApp message it came in. To have it sent again, email hello@fitafricafest.com or ask the Rep who sold it to you.

At the gate, you can also give your name or the last four digits of your phone number.',
     11),
    ('Is there an age limit?',
     'Yes. Everyone must be 18 or over, Plus-Ones included, because the evening serves alcohol.',
     12)
  ) AS seed
 WHERE NOT EXISTS (SELECT 1 FROM faqs);

INSERT INTO programme_items (title, description, label, starts_at, ends_at, position, created_at, updated_at)
SELECT seed.column1, seed.column2, seed.column3, NULL, NULL, seed.column4, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
  FROM (VALUES
    ('Check-in', 'Show your ticket at the gate and get your wristband: neon for Guests, blue for Plus-Ones.', 'Morning (TBC)', 1),
    ('Group workouts', 'Group sessions to start the day. Go at a pace that suits you.', 'Morning (TBC)', 2),
    ('Rave', 'The night, with the people you trained with.', 'Evening (TBC)', 3)
  ) AS seed
 WHERE NOT EXISTS (SELECT 1 FROM programme_items);
