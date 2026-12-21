import { THE_SWEAT } from "../event";
import { spokenTime as spoken } from "../lagos-time";
import { naira } from "../money";
import { VENUE } from "../site";
import { EMAIL_HEADER } from "./header";
import { QR_CONTENT_ID, type TicketEmail } from "./ticket-email";

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface SweatPassEmailFor {
	name: string;
	/** Signed up by a parent or guardian: the email speaks to them, and offers no Rave. */
	forMinor: boolean;
	/** The Ticket price now, for the upgrade line. */
	priceKobo: number;
}

/**
 * The email that carries one Sweat Pass (#43): its link as text and as a
 * button beside the QR image, The Sweat's times and the venue, and for an
 * adult the invitation to The Rave. With `qr: false` the image is left out.
 */
export function sweatPassEmail(pass: SweatPassEmailFor, link: string, upgradeLink: string, options: { qr?: boolean } = {}): TicketEmail {
	const { qr = true } = options;
	const firstName = pass.name.trim().split(/\s+/)[0];
	const subject = pass.forMinor ? `${firstName}'s Fit Africa Fest Free Workout Pass` : "You're in: your Fit Africa Fest Free Workout Pass";
	const greeting = pass.forMinor ? "Hello," : `Hi ${firstName},`;
	const intro = pass.forMinor
		? `Here is ${pass.name.trim()}'s Free Workout Pass for the Morning Workout at Fit Africa Fest on Saturday 5 December 2026.`
		: "You're in for the Morning Workout at Fit Africa Fest on Saturday 5 December 2026.";
	const when = `Accreditation opens at ${spoken(THE_SWEAT.accreditationAt)}, we move at ${spoken(THE_SWEAT.startsAt)}, and we're done by ${spoken(THE_SWEAT.endsAt)}, at ${VENUE.name}, ${VENUE.area}.`;
	const gate = "Show its QR code at the gate. It gets you into the Morning Workout only.";
	const keep = "Keep this email: the link opens the pass whenever you need it.";
	const rave = pass.forMinor
		? null
		: { title: "You work out by day. Now rave by night.", line: `The after party starts at 8pm. ${naira(pass.priceKobo)} gets you and a Plus-One in.` };

	const text = [
		greeting,
		"",
		intro,
		when,
		"",
		`Open the Free Workout Pass: ${link}`,
		"",
		`${gate} ${keep}`,
		...(rave ? ["", rave.title, `${rave.line} I'm in for the rave: ${upgradeLink}`] : []),
		"",
		"Fit Africa Fest",
	].join("\n");

	const safeLink = escapeHtml(link);
	const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f3f3ef;color:#0b0c0e;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
${EMAIL_HEADER}
<div style="max-width:480px;margin:0 auto;background:#ffffff;padding:24px;border-radius:12px">
<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>
<p style="margin:0 0 16px">${escapeHtml(intro)}</p>
<p style="margin:0 0 16px">${escapeHtml(when)}</p>
${qr ? `<p style="margin:0 0 16px;text-align:center"><img src="cid:${QR_CONTENT_ID}" width="240" height="240" alt="QR code for the Free Workout Pass" style="display:inline-block;width:240px;height:240px"></p>\n` : ""}<p style="margin:0 0 16px;text-align:center"><a href="${safeLink}" style="display:inline-block;padding:12px 24px;background:#0b0c0e;color:#e6ff3a;font-weight:bold;text-decoration:none;border-radius:999px">Open the Free Workout Pass</a></p>
<p style="margin:0 0 16px">${escapeHtml(gate)}</p>
<p style="margin:0 0 16px;font-size:14px;color:#5d6066">If the button does not work, open this link: <a href="${safeLink}" style="color:#0b0c0e;word-break:break-all">${safeLink}</a></p>
<p style="margin:0;font-size:14px;color:#5d6066">${keep}</p>
${
	rave
		? `<div style="margin:24px 0 0;padding:20px;background:#0b0c0e;color:#ffffff;border-radius:12px">
<p style="margin:0 0 8px;font-weight:bold;font-size:20px;color:#e6ff3a">${escapeHtml(rave.title)}</p>
<p style="margin:0 0 16px">${escapeHtml(rave.line)}</p>
<p style="margin:0"><a href="${escapeHtml(upgradeLink)}" style="display:inline-block;padding:12px 24px;background:#e6ff3a;color:#0b0c0e;font-weight:bold;text-decoration:none;border-radius:999px">I'm in for the rave</a></p>
</div>
`
		: ""
}</div>
</body>
</html>`;

	return { subject, html, text };
}
