import { SITE_ORIGIN } from "../site";

/**
 * The logo bar above every Guest email: the icon and the name on ink, drawn by
 * scripts/logo.mjs. It loads from the live site, so a client that blocks images
 * shows the name as alt text instead.
 */
export const EMAIL_HEADER = `<div style="max-width:480px;margin:0 auto 12px"><img src="${SITE_ORIGIN}/brand/email-logo.png" width="480" height="64" alt="Fit Africa Fest" style="display:block;width:100%;height:auto;border:0;border-radius:12px;"></div>`;
