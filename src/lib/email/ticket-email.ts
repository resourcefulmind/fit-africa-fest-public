import { naira } from "../money";
import type { PaidWithCode, TicketKind } from "../sales/tickets";
import { CONTACT_EMAIL, VENUE } from "../site";
import { EMAIL_HEADER } from "./header";

/** The inline QR image's Content-ID; the HTML shows it with `cid:ticket-qr`. */
export const QR_CONTENT_ID = "ticket-qr";

export interface TicketEmail {
	subject: string;
	html: string;
	text: string;
}

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Who a Ticket is for, and the Registration it belongs to. */
export interface TicketEmailFor {
	name: string;
	kind: TicketKind;
	/** The Guest who registered, named in a Plus-One's email. */
	guestName?: string | null;
	/** True when the Registration has a Plus-One, so the Guest's email says how that Ticket reaches them. */
	hasPlusOne?: boolean;
	channel?: "online" | "assisted" | null;
	/** What the Guest paid with a Promoter Code; never set on a Plus-One's Ticket. */
	paidWithCode?: PaidWithCode | null;
	/** The name of the Squad the Guest belongs to; null or absent outside a Squad. */
	squad?: string | null;
	/** For a Committee Guest (ADR 0008), the committee member the email goes to, who forwards it. */
	committee?: string | null;
}

/**
 * The email that carries one Ticket. The link is there as plain text and as
 * a button beside the QR image, because some webmail clients block `cid:`
 * images and the link alone always works. With `qr: false` the image is left
 * out (the outbox's fallback after failed attempts).
 */
export function ticketEmail(ticket: TicketEmailFor, link: string, options: { qr?: boolean } = {}): TicketEmail {
	const { qr = true } = options;
	const committee = ticket.committee ?? null;
	// A Committee Guest's email reaches the member, who passes it on to the guest.
	const firstName = (committee ?? ticket.name).trim().split(/\s+/)[0];
	const subject = committee ? `${ticket.name}: a guest ticket for Fit Africa Fest` : "Your Fit Africa Fest ticket";
	const intro = committee
		? [
				"Here is a guest ticket for Fit Africa Fest on Saturday 5 December 2026, from the Organising Committee.",
				"Forward this email, or the link below, to one guest.",
				"It gets them into the Morning Workout and The Rave.",
			].join(" ")
		: [
				"Here is your ticket for Fit Africa Fest on Saturday 5 December 2026.",
				...(ticket.kind === "plus_one" ? [ticket.guestName ? `You are coming as ${ticket.guestName}'s Plus-One.` : "You are coming as a Plus-One."] : []),
			].join(" ");
	const where = `It is at ${VENUE.name}, ${VENUE.area}. Bring photo ID: entry is for people aged 18 and over.`;
	const keep = "Keep this email: the link opens your ticket whenever you need it.";
	// The Plus-One's link reaches them only by their own email, or from the page or Rep the Guest paid.
	const plusOneLine =
		ticket.kind === "guest" && ticket.hasPlusOne
			? ticket.channel === "assisted"
				? "Your Plus-One has their own ticket. The Rep who sold you yours can send it to them on WhatsApp."
				: `Your Plus-One has their own ticket. If you did not give their email, send them the link from the page you saw after paying, or ask us at ${CONTACT_EMAIL}.`
			: null;
	const squadLine = ticket.squad ? `Squad: ${ticket.squad}` : null;
	const paidLine = ticket.kind === "guest" && ticket.paidWithCode ? `Paid ${naira(ticket.paidWithCode.kobo)} with code ${ticket.paidWithCode.code}.` : null;

	const text = [
		`Hi ${firstName},`,
		"",
		intro,
		where,
		...(squadLine ? ["", squadLine] : []),
		"",
		`Open your ticket: ${link}`,
		"",
		`Show its QR code at the gate. ${keep}`,
		...(plusOneLine ? ["", plusOneLine] : []),
		...(paidLine ? ["", paidLine] : []),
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
<p style="margin:0 0 16px">${escapeHtml(intro)} Show its QR code at the gate.</p>
<p style="margin:0 0 16px">${escapeHtml(where)}</p>
${squadLine ? `<p style="margin:0 0 16px">${escapeHtml(squadLine)}</p>\n` : ""}${qr ? `<p style="margin:0 0 16px;text-align:center"><img src="cid:${QR_CONTENT_ID}" width="240" height="240" alt="QR code for your ticket" style="display:inline-block;width:240px;height:240px"></p>\n` : ""}<p style="margin:0 0 16px;text-align:center"><a href="${safeLink}" style="display:inline-block;padding:12px 24px;background:#0b0c0e;color:#e6ff3a;font-weight:bold;text-decoration:none;border-radius:999px">Open your ticket</a></p>
<p style="margin:0 0 16px;font-size:14px;color:#5d6066">If the button does not work, open this link: <a href="${safeLink}" style="color:#0b0c0e;word-break:break-all">${safeLink}</a></p>
${plusOneLine ? `<p style="margin:0 0 16px">${escapeHtml(plusOneLine)}</p>\n` : ""}${paidLine ? `<p style="margin:0 0 16px">${escapeHtml(paidLine)}</p>\n` : ""}<p style="margin:0;font-size:14px;color:#5d6066">${keep}</p>
</div>
</body>
</html>`;

	return { subject, html, text };
}
