-- Fit Africa Fest's Instagram and TikTok accounts, set in Admin settings:
-- the footer links to them, and /instagram and /tiktok forward to them, so
-- the codes printed on the Wristbands keep working if a handle changes.
-- Each holds the handle alone, lower case, without the '@'; NULL hides it.
ALTER TABLE site_settings ADD COLUMN instagram_handle TEXT
  CHECK (instagram_handle IS NULL OR (length(instagram_handle) BETWEEN 1 AND 30 AND instagram_handle NOT GLOB '*[^a-z0-9._]*'));
ALTER TABLE site_settings ADD COLUMN tiktok_handle TEXT
  CHECK (tiktok_handle IS NULL OR (length(tiktok_handle) BETWEEN 2 AND 24 AND tiktok_handle NOT GLOB '*[^a-z0-9._]*'));

UPDATE site_settings SET instagram_handle = 'fitnessfirsf1', tiktok_handle = 'fitnessfestf1' WHERE id = 1;
