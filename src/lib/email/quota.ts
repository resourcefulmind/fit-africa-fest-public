import type { EmailMessage, EmailSender } from "./sender";

/**
 * Resend Free allows 100 emails per UTC calendar day, counting every
 * recipient. Sign-in links and Ticket emails share this one counter, kept in
 * the `outbox` table: a row counts while its `sent_at` falls inside today.
 */
export const RESEND_DAILY_LIMIT = 100;

export const DAY_MS = 24 * 60 * 60 * 1000;

/** 00:00 UTC of the day containing `now` (01:00 WAT). */
export function utcDayStart(now: number): number {
	return now - (now % DAY_MS);
}

/**
 * The SQL count of emails sent, or being sent, between two bound instants.
 * Every statement that claims a quota place uses this one expression, so
 * sign-in links and the Ticket outbox drain share one counter.
 */
export const emailsInDaySql = (start: string, end: string) =>
	`(SELECT COUNT(*) FROM outbox WHERE channel = 'email' AND sent_at >= ${start} AND sent_at < ${end})`;

/** Emails sent, or being sent, in the UTC day containing `now`. */
export async function emailsSentToday(db: D1Database, now: number): Promise<number> {
	const row = await db
		.prepare(`SELECT ${emailsInDaySql("?1", "?2")} AS n`)
		.bind(utcDayStart(now), utcDayStart(now) + DAY_MS)
		.first<{ n: number }>();
	return row?.n ?? 0;
}

export type SendOutcome = "sent" | "quota" | "failed";

export interface SendOptions {
	/** What kind of email this is, e.g. `signin_link` or `ticket`. */
	template: string;
	now: number;
	staffId?: number;
	ticketId?: string;
	/** Defaults to the full Resend allowance. */
	limit?: number;
}

/**
 * Sends one email now if today's quota has room. The quota place is claimed
 * in the same statement that checks it, so concurrent sends cannot pass the
 * limit; a failed send gives its place back.
 */
export async function sendEmail(
	deps: { db: D1Database; sender: EmailSender },
	message: Omit<EmailMessage, "idempotencyKey">,
	options: SendOptions,
): Promise<SendOutcome> {
	const { db, sender } = deps;
	const { now, limit = RESEND_DAILY_LIMIT } = options;
	const dayStart = utcDayStart(now);

	const claimed = await db
		.prepare(
			`INSERT INTO outbox (channel, ticket_id, staff_id, template, status, attempts, send_after, sent_at, created_at)
			 SELECT 'email', ?1, ?2, ?3, 'sending', 1, ?4, ?4, ?4
			  WHERE ${emailsInDaySql("?5", "?6")} < ?7
			 RETURNING id`,
		)
		.bind(options.ticketId ?? null, options.staffId ?? null, options.template, now, dayStart, dayStart + DAY_MS, limit)
		.first<{ id: number }>();
	if (claimed === null) return "quota";

	let result;
	try {
		result = await sender.send({ ...message, idempotencyKey: `outbox-${claimed.id}` });
	} catch (error) {
		result = { ok: false as const, status: 0, name: String(error) };
	}

	if (result.ok) {
		await db.prepare(`UPDATE outbox SET status = 'sent' WHERE id = ?1`).bind(claimed.id).run();
		return "sent";
	}
	await db
		.prepare(`UPDATE outbox SET status = 'failed', sent_at = NULL, last_error = ?2 WHERE id = ?1`)
		.bind(claimed.id, `${result.status} ${result.name ?? ""}`.trim())
		.run();
	return "failed";
}
