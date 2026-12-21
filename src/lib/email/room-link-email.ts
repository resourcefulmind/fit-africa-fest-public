import { naira } from "../money";
import { VENUE } from "../site";
import { EMAIL_HEADER } from "./header";
import type { TicketEmail } from "./ticket-email";

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// An unpaid link holds nothing, and money for a room that could not be added is returned.
const LAST_LINE =
	"This link does not keep a Deluxe Suite for you. The suite is yours once your payment is confirmed, if one is still free. Your ticket then shows it. If every suite has gone, or the last day to book has passed, you will get that money back.";

/**
 * The email that carries a room payment link (#11): the Paystack Checkout an
 * Admin or Rep made for a room added to a paid Registration. The room is the
 * Guest's once Paystack confirms the payment, if one is still free then.
 */
export function roomLinkEmail(guest: { name: string }, link: string, amountKobo: number): TicketEmail {
	const firstName = guest.name.trim().split(/\s+/)[0];
	const price = naira(amountKobo);
	const subject = "Pay for your Deluxe Suite at Fit Africa Fest";
	const what = `a Deluxe Suite at ${VENUE.shortName} for the night of Saturday 5 December 2026`;

	const text = [
		`Hi ${firstName},`,
		"",
		`Here is your link to pay ${price} for ${what}.`,
		"",
		`Pay with Paystack: ${link}`,
		"",
		LAST_LINE,
		"",
		"Fit Africa Fest",
	].join("\n");

	const safeLink = escapeHtml(link);
	const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f3f3ef;color:#0b0c0e;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
${EMAIL_HEADER}
<div style="max-width:480px;margin:0 auto;background:#ffffff;padding:24px;border-radius:12px">
<p style="margin:0 0 16px">Hi ${escapeHtml(firstName)},</p>
<p style="margin:0 0 16px">Here is your link to pay ${price} for ${what}.</p>
<p style="margin:0 0 16px;text-align:center"><a href="${safeLink}" style="display:inline-block;padding:12px 24px;background:#0b0c0e;color:#e6ff3a;font-weight:bold;text-decoration:none;border-radius:999px">Pay ${price} with Paystack</a></p>
<p style="margin:0 0 16px;font-size:14px;color:#5d6066">If the button does not work, open this link: <a href="${safeLink}" style="color:#0b0c0e;word-break:break-all">${safeLink}</a></p>
<p style="margin:0;font-size:14px;color:#5d6066">${LAST_LINE}</p>
</div>
</body>
</html>`;

	return { subject, html, text };
}
