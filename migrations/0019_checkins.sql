-- Check-ins (#19; spec: Design > Door): what every Door phone recorded,
-- synced whenever it has signal. One row per code and half of the day, the
-- earliest any phone recorded; a later one from another phone is kept in
-- checkin_conflicts for an Admin to look at. Keyed by code, which a Ticket and
-- a Sweat Pass never share. Instants are integer epoch milliseconds (UTC).
CREATE TABLE checkins (
  -- 'sweat' (05:00 to 13:00 Lagos time on the phone) or 'rave'.
  part TEXT NOT NULL CHECK (part IN ('sweat', 'rave')),
  code TEXT NOT NULL CHECK (length(code) = 26 AND code NOT GLOB '*[^A-Z2-7]*'),
  -- When the phone recorded it, by the phone's clock.
  scanned_at INTEGER NOT NULL,
  -- A random id each Door phone keeps until it is wiped.
  device_id TEXT NOT NULL CHECK (length(device_id) BETWEEN 8 AND 64),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  synced_at INTEGER NOT NULL,
  PRIMARY KEY (part, code)
);

-- Every other phone's Check-in of the same code and half of the day. A phone
-- sending the same Check-in again is not a second conflict.
CREATE TABLE checkin_conflicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  part TEXT NOT NULL CHECK (part IN ('sweat', 'rave')),
  code TEXT NOT NULL,
  scanned_at INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  synced_at INTEGER NOT NULL,
  UNIQUE (part, code, device_id, scanned_at)
);
