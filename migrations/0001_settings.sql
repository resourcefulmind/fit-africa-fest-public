-- One row of event-wide settings (spec: Design > Data (D1) > settings).
-- Money is integer kobo. Instants are integer epoch milliseconds (UTC).
-- Room Block, room price and Room Cut-off stay NULL until the hotel confirms them.
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  price_kobo INTEGER NOT NULL CHECK (price_kobo > 0),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  room_block INTEGER CHECK (room_block >= 0),
  room_price_kobo INTEGER CHECK (room_price_kobo > 0),
  room_cutoff_at INTEGER,
  change_deadline_at INTEGER NOT NULL,
  sales_open_at INTEGER NOT NULL,
  price_frozen INTEGER NOT NULL DEFAULT 0 CHECK (price_frozen IN (0, 1))
);

-- ₦60,000 and 200 Places.
-- change_deadline_at: changes allowed while now < 2026-11-29T00:00:00+01:00 (end of 28 November WAT).
-- sales_open_at: 2026-11-01T00:00:00+01:00.
INSERT INTO settings (id, price_kobo, capacity, change_deadline_at, sales_open_at)
VALUES (1, 6000000, 200, 1795906800000, 1793487600000);
