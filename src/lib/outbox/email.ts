import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { DAY_MS, emailsInDaySql, emailsSentToday, RESEND_DAILY_LIMIT, utcDayStart } from "../email/quota";
import type { EmailSender, SendResult } from "../email/sender";
import { roomLinkEmail } from "../email/room-link-email";
import { thankYouEmail, type ThankYouEmailFor } from "../email/thank-you-email";
import { sweatPassEmail } from "../email/sweat-pass-email";
import { QR_CONTENT_ID, ticketEmail } from "../email/ticket-email";
import { qrPng, toBase64 } from "../qr-png";
import { paidWithCodeSql, squadNameSql, toPaidWithCode, type TicketKind } from "../sales/tickets";
import { ticketUrl } from "../sales/whatsapp";
import { CONTACT_EMAIL } from "../site";

/**
 * Queues the Ticket email for every Ticket of `registrationId` that has an
 * email address and has never had one queued; Tickets without an address are
 * skipped. Returned as a statement so it joins the batch that issues the
 * Tickets: the email is queued exactly when the Tickets exist.
 */
export function queueTicketEmails(db: D1Database, registrationId: string, now: number): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
			 SELECT 'email', t.id, 'ticket', 'pending', 0, ?2, ?2
			   FROM tickets t
			  WHERE t.registration_id = ?1 AND t.email IS NOT NULL
			    AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.ticket_id = t.id AND o.channel = 'email')`,
		)
		.bind(registrationId, now);
}

/**
 * The `last_error` of a Ticket email cancelled on purpose before it was
 * sent, because the Ticket changed hands or address and a fresh email (if
 * any) was queued in its place, or because an Admin cancelled the
 * Registration. Such a row is `failed` but never failed to send, so the
 * Admin dashboard does not count it.
 */
export const CANCELLED_TICKET_EMAIL = {
	newPerson: "The Ticket now names someone else",
	newAddress: "The Ticket now has a different email address",
	/** WhatsApp: the same person on a new phone number. */
	newNumber: "The Ticket now has a different phone number",
	cancelled: "The Registration was cancelled",
} as const;

/**
 * Ticket emails that genuinely failed and still need an Admin, oldest first:
 * the latest email row of a paid Ticket that still has an address is `failed`
 * (given up after `MAX_ATTEMPTS`, refused by Resend, or a send that died on
 * its last attempt), and was not cancelled on purpose. A later resend that
 * is waiting or sent clears it, because only the latest row counts.
 */
export function failedTicketEmailsStatement(db: D1Database): D1PreparedStatement {
	return db
		.prepare(
			`SELECT t.registration_id AS registrationId, t.name, t.kind, t.email, o.attempts
			   FROM outbox o JOIN tickets t ON t.id = o.ticket_id
			  WHERE o.channel = 'email' AND o.template = 'ticket' AND o.status = 'failed'
			    AND t.email IS NOT NULL
			    AND EXISTS (SELECT 1 FROM registrations r WHERE r.id = t.registration_id AND r.status = 'paid')
			    AND (o.last_error IS NULL OR o.last_error NOT IN (?1, ?2, ?3))
			    AND o.id = (SELECT MAX(l.id) FROM outbox l
			                 WHERE l.ticket_id = o.ticket_id AND l.channel = 'email' AND l.template = 'ticket')
			  ORDER BY o.id`,
		)
		.bind(CANCELLED_TICKET_EMAIL.newPerson, CANCELLED_TICKET_EMAIL.newAddress, CANCELLED_TICKET_EMAIL.cancelled);
}

export interface FailedTicketEmail {
	registrationId: string;
	name: string;
	kind: TicketKind;
	email: string;
	attempts: number;
}

/**
 * For a Ticket that now names a different person (a swapped Guest or Plus-One, found
 * by its new `code`): cancels any of its emails still waiting, which the
 * drain would send to whoever the Ticket names at send time, and queues one
 * to the new person if they gave an address. Append to the batch that changes
 * the Ticket; the new code exists only once that change is written, so a
 * refused change touches nothing. An email already sending cannot be stopped.
 */
export function requeueTicketEmail(db: D1Database, code: string, now: number): D1PreparedStatement[] {
	return [
		db
			.prepare(
				`UPDATE outbox SET status = 'failed', last_error = ?2
				  WHERE channel = 'email' AND status = 'pending'
				    AND ticket_id = (SELECT id FROM tickets WHERE code = ?1)`,
			)
			.bind(code, CANCELLED_TICKET_EMAIL.newPerson),
		db
			.prepare(
				`INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
				 SELECT 'email', t.id, 'ticket', 'pending', 0, ?2, ?2
				   FROM tickets t
				  WHERE t.code = ?1 AND t.email IS NOT NULL`,
			)
			.bind(code, now),
	];
}

export type ResendOutcome = "queued" | "already-queued" | "no-email" | "not-found";

/**
 * Queues the Ticket with `code` to be emailed again, as a new outbox row (a
 * new email with its own Idempotency-Key) that waits for the quota like any
 * other. A Rep may resend only their own sales' Tickets; an Admin any. While
 * an email for the Ticket is still waiting or sending, nothing more is queued,
 * so repeated taps cannot spend the day's quota.
 */
export async function resendTicketEmail(
	db: D1Database,
	code: string,
	staff: StaffMember,
	now: number,
): Promise<ResendOutcome> {
	// A cancelled Registration's Tickets no longer work, so they are not sent again.
	const visible = `t.code = ?1 AND r.status = 'paid' AND (?2 = 'admin' OR r.rep_id = ?3)`;
	const [inserted] = await db.batch([
		db
			.prepare(
				`INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
				 SELECT 'email', t.id, 'ticket', 'pending', 0, ?4, ?4
				   FROM tickets t JOIN registrations r ON r.id = t.registration_id
				  WHERE ${visible} AND t.email IS NOT NULL
				    AND NOT EXISTS (SELECT 1 FROM outbox o
				                     WHERE o.ticket_id = t.id AND o.channel = 'email' AND o.status IN ('pending', 'sending'))`,
			)
			.bind(code, staff.role, staff.id, now),
		auditAfter(db, {
			by: staff.id,
			action: "ticket.email_resent",
			subject: "ticket",
			subjectId: { sql: "(SELECT id FROM tickets WHERE code = ?)", params: [code] },
			now,
		}),
	]);
	if (inserted.meta.changes === 1) return "queued";

	const ticket = await db
		.prepare(`SELECT t.email FROM tickets t JOIN registrations r ON r.id = t.registration_id WHERE ${visible}`)
		.bind(code, staff.role, staff.id)
		.first<{ email: string | null }>();
	if (ticket === null) return "not-found";
	return ticket.email === null ? "no-email" : "already-queued";
}

export type TicketEmailStatus = { state: "waiting" | "sent" | "failed"; sendAfter: number } | null;

/**
 * Where the latest email for the Ticket with `code` stands, for the Rep's
 * sale screen; null when none was ever queued (no address). Call it only
 * for a Ticket the caller may see.
 */
export async function ticketEmailStatus(db: D1Database, code: string): Promise<TicketEmailStatus> {
	const row = await db
		.prepare(
			`SELECT o.status, o.send_after AS sendAfter
			   FROM outbox o JOIN tickets t ON t.id = o.ticket_id
			  WHERE t.code = ?1 AND o.channel = 'email'
			  ORDER BY o.id DESC LIMIT 1`,
		)
		.bind(code)
		.first<{ status: "pending" | "sending" | "sent" | "failed"; sendAfter: number }>();
	if (row === null) return null;
	const state = row.status === "pending" || row.status === "sending" ? "waiting" : row.status;
	return { state, sendAfter: row.sendAfter };
}

export interface DrainDeps {
	db: D1Database;
	sender: EmailSender;
	/** Origin for the Ticket link, e.g. `https://fitafricafest.com`. */
	origin: string;
}

/**
 * Emails a drain sends per cron run. One, because the 10 ms CPU limit of a
 * Workers Free cron run covers the QR encode, and the first encode in a cold
 * isolate measured about 7 ms (`outbox-impl.md`). One a minute is 1,440 a
 * day, far above Resend's 100.
 */
export const EMAILS_PER_RUN = 1;

/** Attempts before a Ticket email is given up; an Admin or Rep can still resend. */
export const MAX_ATTEMPTS = 5;

/** Wait after failed attempt 1, 2, 3 and 4. */
const RETRY_DELAYS_MS = [1, 5, 15, 60].map((minutes) => minutes * 60_000);

/** Attempts that carry the QR image; later ones send the link alone. */
const ATTEMPTS_WITH_IMAGE = 2;

/**
 * A row still `sending` this long after its claim belongs to a run that died
 * (CPU limit, deploy). It is sent again with the same Idempotency-Key, so
 * Resend does not deliver it twice if the first send did reach it.
 */
const STALE_SENDING_MS = 10 * 60_000;

export interface DrainOptions {
	maxPerRun?: number;
	/** Today's Resend allowance, shared with sign-in links. */
	limit?: number;
}

export interface DrainSummary {
	sent: number;
	/** Waiting emails moved to after midnight UTC because today's quota is used up. */
	deferred: number;
	/** Failed this run and due again later. */
	retrying: number;
	/** Failed this run for good. */
	failed: number;
}

/** The emails the drain sends: a Ticket, a room payment link (#11), a Sweat Pass (#43), or a Thank-you Email. */
const TEMPLATES = `('ticket', 'room_link', 'sweat_pass', 'thank_you')`;

/**
 * Of the day's Resend allowance, the emails a Sweat Pass may never use, so a
 * busy free sign-up day cannot hold back a paid Ticket (docs/specs/sweat-pass.md).
 */
export const SWEAT_PASS_EMAIL_RESERVE = 40;

/**
 * Of the day's Resend allowance, the emails Thank-you Emails always leave free,
 * so staff can still sign in while they go out (docs/specs/thank-you-emails.md).
 */
export const THANK_YOU_EMAIL_RESERVE = 10;

/** The `last_error` of a Sweat Pass message dropped because its holder now has a Ticket. */
export const UPGRADED_SWEAT_PASS = "The Sweat Pass was upgraded to a Ticket";

type DueRow = { id: number; email: string; name: string } & (
	| {
			template: "ticket";
			kind: TicketKind;
			code: string;
			guestName: string | null;
			hasPlusOne: number | null;
			channel: "online" | "assisted" | null;
			paidKobo: number | null;
			paidCode: string | null;
			squad: string | null;
			committee: string | null;
	  }
	| { template: "room_link"; url: string; amountKobo: number }
	| { template: "sweat_pass"; code: string; forMinor: number; priceKobo: number }
	| {
			template: "thank_you";
			tyVersion: ThankYouEmailFor["version"];
			tyAudience: ThankYouEmailFor["audience"];
			tyChildren: string;
			tyAlsoRave: number;
			tyGateAt: number | null;
			tyMorningPlace: number | null;
			tySignedUpAt: number | null;
			tyMailingList: number;
			tyDriveLink: string;
	  }
);

/**
 * Sends the Ticket, room link and Sweat Pass emails that are due, within
 * today's Resend quota: paid ones first, oldest first, then Sweat Passes,
 * which stop while fewer than `SWEAT_PASS_EMAIL_RESERVE` are left today. A
 * room link still waiting when the Registration already has its room, or a
 * Sweat Pass's email once it was upgraded, is dropped, not sent. Once the
 * quota is used up, every waiting email is moved to midnight UTC in one
 * statement, so later runs today do no work for them.
 */
export async function drainEmailOutbox(deps: DrainDeps, now: number, options: DrainOptions = {}): Promise<DrainSummary> {
	const { db, sender, origin } = deps;
	const { maxPerRun = EMAILS_PER_RUN, limit = RESEND_DAILY_LIMIT } = options;
	const dayStart = utcDayStart(now);
	const summary: DrainSummary = { sent: 0, deferred: 0, retrying: 0, failed: 0 };

	const [, , , { results: due }] = await db.batch<DueRow>([
		db
			.prepare(
				`UPDATE outbox
				    SET status = CASE WHEN attempts >= ?3 THEN 'failed' ELSE 'pending' END,
				        sent_at = NULL, send_after = ?1, last_error = 'run ended while sending'
				  WHERE channel = 'email' AND template IN ${TEMPLATES} AND status = 'sending' AND sent_at <= ?2`,
			)
			.bind(now, now - STALE_SENDING_MS, MAX_ATTEMPTS),
		db.prepare(
			`UPDATE outbox SET status = 'failed', last_error = 'The Registration has its room now'
			  WHERE channel = 'email' AND template = 'room_link' AND status = 'pending'
			    AND EXISTS (SELECT 1 FROM payment_attempts a JOIN registrations r ON r.id = a.registration_id
			                 WHERE a.reference = outbox.payment_reference AND r.has_room = 1)`,
		),
		db
			.prepare(
				`UPDATE outbox SET status = 'failed', last_error = ?1
				  WHERE channel = 'email' AND template = 'sweat_pass' AND status = 'pending'
				    AND sweat_pass_id IN (SELECT id FROM sweat_passes WHERE status <> 'active')`,
			)
			.bind(UPGRADED_SWEAT_PASS),
		db
			.prepare(
				`SELECT o.id, o.template, COALESCE(t.email, sp.email, r.guest_email, ty.email) AS email, COALESCE(t.name, sp.name, r.guest_name, ty.name) AS name,
				        t.kind, COALESCE(t.code, sp.code) AS code, a.authorization_url AS url, a.amount_kobo AS amountKobo,
				        tr.guest_name AS guestName, tr.has_plus_one AS hasPlusOne, tr.channel, ${paidWithCodeSql("t", "tr")}, ${squadNameSql("tr")},
				        -- The member's wording only while the Ticket still goes to the member, not once it is the guest's own.
				        (SELECT c.member_name FROM committee_issues c WHERE c.id = tr.committee_issue_id AND c.member_email IS t.email) AS committee,
				        sp.for_minor AS forMinor, (SELECT price_kobo FROM settings WHERE id = 1) AS priceKobo,
				        ty.version AS tyVersion, ty.audience AS tyAudience, ty.children AS tyChildren, ty.also_rave AS tyAlsoRave,
				        ty.gate_at AS tyGateAt, ty.morning_place AS tyMorningPlace, ty.signed_up_at AS tySignedUpAt,
				        ty.mailing_list AS tyMailingList, ty.drive_link AS tyDriveLink
				   FROM outbox o
				   LEFT JOIN tickets t ON o.template = 'ticket' AND t.id = o.ticket_id
				   LEFT JOIN registrations tr ON tr.id = t.registration_id
				   LEFT JOIN payment_attempts a ON o.template = 'room_link' AND a.reference = o.payment_reference
				   LEFT JOIN registrations r ON r.id = a.registration_id
				   LEFT JOIN sweat_passes sp ON o.template = 'sweat_pass' AND sp.id = o.sweat_pass_id
				   LEFT JOIN thank_you_emails ty ON o.template = 'thank_you' AND ty.email = o.thank_you_email
				  WHERE o.channel = 'email' AND o.template IN ${TEMPLATES} AND o.status = 'pending' AND o.send_after <= ?1
				    AND (t.id IS NOT NULL OR (a.authorization_url IS NOT NULL AND r.guest_email IS NOT NULL)
				         OR (sp.id IS NOT NULL AND sp.status = 'active') OR ty.email IS NOT NULL)
				  ORDER BY CASE o.template WHEN 'thank_you' THEN 2 WHEN 'sweat_pass' THEN 1 ELSE 0 END, o.send_after, o.id
				  LIMIT ?2`,
			)
			.bind(now, maxPerRun),
	]);

	for (const row of due) {
		// Claims the row and a quota place in one statement, as `sendEmail` does.
		// A Sweat Pass may not take the places kept for paid emails, nor a Thank-you Email those kept for sign-ins.
		const cap =
			row.template === "sweat_pass" ? limit - SWEAT_PASS_EMAIL_RESERVE : row.template === "thank_you" ? limit - THANK_YOU_EMAIL_RESERVE : limit;
		const claimed = await db
			.prepare(
				`UPDATE outbox SET status = 'sending', sent_at = ?2, attempts = attempts + 1
				  WHERE id = ?1 AND status = 'pending' AND ${emailsInDaySql("?3", "?4")} < ?5
				 RETURNING attempts`,
			)
			.bind(row.id, now, dayStart, dayStart + DAY_MS, cap)
			.first<{ attempts: number }>();
		if (claimed === null) {
			const sentToday = await emailsSentToday(db, now);
			if (sentToday < cap) continue; // another run took this row
			if ((row.template === "sweat_pass" || row.template === "thank_you") && sentToday < limit) {
				// Only the reserve is left: this kind waits for tomorrow, paid emails and sign-ins carry on.
				summary.deferred += await deferToTomorrow(db, now, `('${row.template}')`);
				continue;
			}
			summary.deferred += await deferToTomorrow(db, now);
			break;
		}

		const result =
			row.template === "room_link"
				? await sendRoomLink(sender, row)
				: row.template === "thank_you"
					? await sendThankYou(sender, row)
					: row.template === "sweat_pass"
					? await sendSweatPass(sender, row, origin, claimed.attempts)
					: await sendTicket(sender, row, origin, claimed.attempts);
		const outcome = classify(result);

		if (outcome === "sent") {
			await db
				.prepare(`UPDATE outbox SET status = 'sent', provider_id = ?2, last_error = NULL WHERE id = ?1`)
				.bind(row.id, result.ok ? result.id : null)
				.run();
			summary.sent++;
			continue;
		}

		const error = result.ok ? "" : `${result.status} ${result.name ?? ""}`.trim();
		if (outcome === "quota") {
			// Resend counts more than we do (e.g. a send from its dashboard).
			// Not this email's fault, so the attempt is handed back too.
			await db
				.prepare(
					`UPDATE outbox SET status = 'pending', sent_at = NULL, attempts = attempts - 1, send_after = ?2, last_error = ?3
					  WHERE id = ?1`,
				)
				.bind(row.id, dayStart + DAY_MS, error)
				.run();
			summary.deferred += 1 + (await deferToTomorrow(db, now));
			break;
		}

		const giveUp = outcome === "fatal" || claimed.attempts >= MAX_ATTEMPTS;
		await db
			.prepare(
				`UPDATE outbox SET status = ?2, sent_at = NULL, send_after = ?3, last_error = ?4 WHERE id = ?1`,
			)
			.bind(row.id, giveUp ? "failed" : "pending", now + (RETRY_DELAYS_MS[claimed.attempts - 1] ?? 0), error)
			.run();
		if (giveUp) summary.failed++;
		else summary.retrying++;
	}
	return summary;
}

/** A Sweat Pass email, with the QR image on its first attempts like a Ticket's. */
async function sendSweatPass(
	sender: EmailSender,
	row: Extract<DueRow, { template: "sweat_pass" }>,
	origin: string,
	attempt: number,
): Promise<SendResult> {
	const link = ticketUrl(origin, row.code);
	const withImage = attempt <= ATTEMPTS_WITH_IMAGE;
	const message = {
		to: row.email,
		...sweatPassEmail({ name: row.name, forMinor: row.forMinor === 1, priceKobo: row.priceKobo }, link, `${origin}/register?pass=${row.code}`, {
			qr: withImage,
		}),
		idempotencyKey: withImage ? `outbox-${row.id}` : `outbox-${row.id}-link`,
	};
	const attachments = withImage
		? [{ filename: "sweat-pass-qr.png", content: toBase64(qrPng(link)), content_type: "image/png", content_id: QR_CONTENT_ID }]
		: undefined;
	try {
		return await sender.send(attachments ? { ...message, attachments } : message);
	} catch (error) {
		return { ok: false, status: 0, name: String(error) };
	}
}

/** A Thank-you Email, from the values stored when it was queued; replies go to hello@. */
async function sendThankYou(sender: EmailSender, row: Extract<DueRow, { template: "thank_you" }>): Promise<SendResult> {
	const email = thankYouEmail(
		{
			version: row.tyVersion,
			audience: row.tyAudience,
			name: row.name,
			children: JSON.parse(row.tyChildren) as string[],
			alsoRave: row.tyAlsoRave === 1,
			gateAt: row.tyGateAt,
			morningPlace: row.tyMorningPlace,
			signedUpAt: row.tySignedUpAt,
			mailingList: row.tyMailingList === 1,
		},
		row.tyDriveLink,
	);
	try {
		return await sender.send({
			to: row.email,
			replyTo: CONTACT_EMAIL,
			subject: email.subject,
			html: email.html,
			text: email.text,
			idempotencyKey: `outbox-${row.id}`,
		});
	} catch (error) {
		return { ok: false, status: 0, name: String(error) };
	}
}

/** A room link email: no image, so one body and one Idempotency-Key for every attempt. */
async function sendRoomLink(sender: EmailSender, row: Extract<DueRow, { template: "room_link" }>): Promise<SendResult> {
	try {
		return await sender.send({ to: row.email, ...roomLinkEmail(row, row.url, row.amountKobo), idempotencyKey: `outbox-${row.id}` });
	} catch (error) {
		return { ok: false, status: 0, name: String(error) };
	}
}

async function sendTicket(
	sender: EmailSender,
	row: Extract<DueRow, { template: "ticket" }>,
	origin: string,
	attempt: number,
): Promise<SendResult> {
	const link = ticketUrl(origin, row.code);
	const withImage = attempt <= ATTEMPTS_WITH_IMAGE;
	const message = {
		to: row.email,
		...ticketEmail({ ...row, hasPlusOne: row.hasPlusOne === 1, paidWithCode: toPaidWithCode(row) }, link, { qr: withImage }),
		// One key per body: Resend refuses a reused key with a different body.
		idempotencyKey: withImage ? `outbox-${row.id}` : `outbox-${row.id}-link`,
	};
	const attachments = withImage
		? [{ filename: "ticket-qr.png", content: toBase64(qrPng(link)), content_type: "image/png", content_id: QR_CONTENT_ID }]
		: undefined;
	try {
		return await sender.send(attachments ? { ...message, attachments } : message);
	} catch (error) {
		return { ok: false, status: 0, name: String(error) };
	}
}

/**
 * What a Resend answer means for the row (resend.md, error table). An
 * address Resend refuses is not retried; a key or domain problem (401, 403)
 * is retried, since a human can fix it before the attempts run out.
 */
function classify(result: SendResult): "sent" | "quota" | "fatal" | "retry" {
	if (result.ok) return "sent";
	if (result.name === "daily_quota_exceeded" || result.name === "monthly_quota_exceeded") return "quota";
	if (result.status === 400 || result.status === 422) return "fatal";
	return "retry";
}

/** Moves every waiting email of `templates` to 00:00 UTC tomorrow; returns how many. */
async function deferToTomorrow(db: D1Database, now: number, templates: string = TEMPLATES): Promise<number> {
	const tomorrow = utcDayStart(now) + DAY_MS;
	const result = await db
		.prepare(
			`UPDATE outbox SET send_after = ?1
			  WHERE channel = 'email' AND template IN ${templates} AND status = 'pending' AND send_after < ?1`,
		)
		.bind(tomorrow)
		.run();
	return result.meta.changes;
}
