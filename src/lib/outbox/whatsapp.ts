import type { TicketKind } from "../sales/tickets";
import { sendTemplate, TEMPLATES, type TemplateMessage, type WhatsappConfig } from "../whatsapp/cloud-api";
import { CANCELLED_TICKET_EMAIL, UPGRADED_SWEAT_PASS } from "./email";

/**
 * Ticket messages by WhatsApp (#16): outbox rows with `channel = 'whatsapp'`,
 * queued beside the Ticket email in the same batch, and sent by
 * `drainWhatsappOutbox` once Meta's keys exist. The row names only the
 * Ticket: the drain reads its phone, name and kind at send time.
 */

/**
 * Queues a WhatsApp message for every Ticket of `registrationId` with a
 * phone that has never had one queued. Append it to the batch that issues the
 * Tickets, next to `queueTicketEmails`.
 */
export function queueTicketWhatsapps(db: D1Database, registrationId: string, now: number): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
			 SELECT 'whatsapp', t.id, 'ticket', 'pending', 0, ?2, ?2
			   FROM tickets t
			  WHERE t.registration_id = ?1 AND t.phone IS NOT NULL
			    AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.ticket_id = t.id AND o.channel = 'whatsapp')`,
		)
		.bind(registrationId, now);
}

/**
 * For a Ticket that now names someone else (found by its new `code`): cancels
 * its waiting message and queues one to the new person. Append to the batch
 * that swaps the Ticket, as `requeueTicketEmail` does; a message already sent
 * stays with the first person, whose link no longer works.
 */
export function requeueTicketWhatsapp(db: D1Database, code: string, now: number): D1PreparedStatement[] {
	return [
		db
			.prepare(
				`UPDATE outbox SET status = 'failed', last_error = ?2
				  WHERE channel = 'whatsapp' AND status = 'pending'
				    AND ticket_id = (SELECT id FROM tickets WHERE code = ?1)`,
			)
			.bind(code, CANCELLED_TICKET_EMAIL.newPerson),
		db
			.prepare(
				`INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
				 SELECT 'whatsapp', t.id, 'ticket', 'pending', 0, ?2, ?2
				   FROM tickets t
				  WHERE t.code = ?1 AND t.phone IS NOT NULL`,
			)
			.bind(code, now),
	];
}

/**
 * For the same person on a new number: cancels the Ticket's waiting message
 * and queues one to the new number. `ticketLosingPhone` is SQL selecting the
 * Ticket's id only while its phone is about to change, read before the
 * Ticket is updated; its parameters come from the caller's bind.
 */
export function newNumberWhatsappSql(ticketLosingPhone: string): { cancel: string; queue: string } {
	return {
		cancel: `UPDATE outbox SET status = 'failed', last_error = '${CANCELLED_TICKET_EMAIL.newNumber}'
		          WHERE channel = 'whatsapp' AND status = 'pending' AND ticket_id = (${ticketLosingPhone})`,
		queue: `INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
		        SELECT 'whatsapp', id, 'ticket', 'pending', 0, ?1, ?1 FROM (${ticketLosingPhone})`,
	};
}

/** What the sale page shows for a Ticket's latest WhatsApp message. */
export type WhatsappStatus =
	| { state: "waiting"; held: boolean }
	| { state: "sent" | "delivered" | "read" }
	| { state: "failed"; reason: string | null }
	| null;

/**
 * Where the latest WhatsApp message for the Ticket with `code` stands; null
 * when none was ever queued. `held` means it is waiting on Meta (no keys yet,
 * or the template is not approved). Call it only for a Ticket the caller may see.
 */
export async function ticketWhatsappStatus(db: D1Database, code: string): Promise<WhatsappStatus> {
	const row = await db
		.prepare(
			`SELECT o.status, o.receipt, o.last_error AS lastError
			   FROM outbox o JOIN tickets t ON t.id = o.ticket_id
			  WHERE t.code = ?1 AND o.channel = 'whatsapp'
			  ORDER BY o.id DESC LIMIT 1`,
		)
		.bind(code)
		.first<{ status: "pending" | "sending" | "sent" | "failed"; receipt: string | null; lastError: string | null }>();
	if (row === null) return null;
	if (row.status === "pending" || row.status === "sending") return { state: "waiting", held: row.lastError?.startsWith(HELD) ?? false };
	if (row.status === "failed") return { state: "failed", reason: row.lastError };
	if (row.receipt === "failed") return { state: "failed", reason: row.lastError };
	return { state: row.receipt === "delivered" || row.receipt === "read" ? row.receipt : "sent" };
}

/** `last_error` prefix for a message waiting on Meta rather than on its own retry. */
export const HELD = "Waiting on Meta:";

export interface WhatsappDrainDeps {
	db: D1Database;
	whatsapp: WhatsappConfig;
}

/**
 * Messages a drain sends per cron run. Each is one request to Meta and little
 * CPU, so a backlog of 240 clears in under an hour.
 */
export const WHATSAPP_PER_RUN = 5;

/**
 * Messages in any 24 hours. Meta lets a business that is not yet verified
 * message 250 different people a day; 240 leaves room for the automatic
 * replies. Raise it once Meta verifies the business (2,000 a day).
 */
export const WHATSAPP_DAILY_LIMIT = 240;

/** Attempts before a message is given up. */
export const WHATSAPP_MAX_ATTEMPTS = 5;

/** Wait after failed attempt 1, 2, 3 and 4. */
const RETRY_DELAYS_MS = [1, 5, 15, 60].map((minutes) => minutes * 60_000);

/** How long every waiting message waits when Meta cannot send for us yet. */
export const HOLD_MS = 60 * 60_000;

/** A row still `sending` this long after its claim belongs to a run that died; it is sent again. */
const STALE_SENDING_MS = 10 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

export interface WhatsappDrainSummary {
	sent: number;
	/** Every waiting message moved an hour on, because Meta cannot send for us yet. */
	held: number;
	retrying: number;
	failed: number;
}

interface DueRow {
	id: number;
	/** A Ticket's kind, or `sweat` for a Sweat Pass (#43). */
	kind: TicketKind | "sweat";
	name: string;
	phone: string;
	code: string;
	guestName: string;
}

/**
 * Sends the WhatsApp messages that are due within the 24-hour limit: paid
 * Tickets first, oldest first, then Sweat Passes. The Guest gets
 * `ticket_ready`, a Plus-One `plus_one_ticket_ready` naming the Guest, a
 * Sweat Pass `sweat_pass_ready`. A message for a Registration that is no
 * longer paid, or for a Sweat Pass that was upgraded, is dropped, not sent.
 */
export async function drainWhatsappOutbox(
	deps: WhatsappDrainDeps,
	now: number,
	options: { maxPerRun?: number; limit?: number } = {},
): Promise<WhatsappDrainSummary> {
	const { db, whatsapp } = deps;
	const { maxPerRun = WHATSAPP_PER_RUN, limit = WHATSAPP_DAILY_LIMIT } = options;
	const summary: WhatsappDrainSummary = { sent: 0, held: 0, retrying: 0, failed: 0 };

	const [, , , { results: due }] = await db.batch<DueRow>([
		db
			.prepare(
				`UPDATE outbox
				    SET status = CASE WHEN attempts >= ?3 THEN 'failed' ELSE 'pending' END,
				        sent_at = NULL, send_after = ?1, last_error = 'run ended while sending'
				  WHERE channel = 'whatsapp' AND status = 'sending' AND sent_at <= ?2`,
			)
			.bind(now, now - STALE_SENDING_MS, WHATSAPP_MAX_ATTEMPTS),
		db
			.prepare(
				`UPDATE outbox SET status = 'failed', last_error = ?1
				  WHERE channel = 'whatsapp' AND status = 'pending'
				    AND ticket_id IN (SELECT t.id FROM tickets t JOIN registrations r ON r.id = t.registration_id WHERE r.status <> 'paid')`,
			)
			.bind(CANCELLED_TICKET_EMAIL.cancelled),
		db
			.prepare(
				`UPDATE outbox SET status = 'failed', last_error = ?1
				  WHERE channel = 'whatsapp' AND template = 'sweat_pass' AND status = 'pending'
				    AND sweat_pass_id IN (SELECT id FROM sweat_passes WHERE status <> 'active')`,
			)
			.bind(UPGRADED_SWEAT_PASS),
		db
			.prepare(
				`SELECT o.id, COALESCE(t.kind, 'sweat') AS kind, COALESCE(t.name, sp.name) AS name,
				        COALESCE(t.phone, sp.phone) AS phone, COALESCE(t.code, sp.code) AS code, r.guest_name AS guestName
				   FROM outbox o
				   LEFT JOIN tickets t ON o.template = 'ticket' AND t.id = o.ticket_id
				   LEFT JOIN registrations r ON r.id = t.registration_id
				   LEFT JOIN sweat_passes sp ON o.template = 'sweat_pass' AND sp.id = o.sweat_pass_id
				  WHERE o.channel = 'whatsapp' AND o.template IN ('ticket', 'sweat_pass') AND o.status = 'pending' AND o.send_after <= ?1
				    AND ((r.status = 'paid' AND t.phone IS NOT NULL) OR sp.status = 'active')
				  ORDER BY o.template = 'sweat_pass', o.send_after, o.id
				  LIMIT ?2`,
			)
			.bind(now, maxPerRun),
	]);

	for (const row of due) {
		// Claims the row and a place in the 24-hour limit in one statement.
		const claimed = await db
			.prepare(
				`UPDATE outbox SET status = 'sending', sent_at = ?2, attempts = attempts + 1
				  WHERE id = ?1 AND status = 'pending' AND ${sentInDaySql("?2")} < ?3
				 RETURNING attempts`,
			)
			.bind(row.id, now, limit)
			.first<{ attempts: number }>();
		if (claimed === null) {
			const sent = await db.prepare(`SELECT ${sentInDaySql("?1")} AS n`).bind(now).first<number>("n");
			if ((sent ?? 0) < limit) continue; // another run took this row
			break; // the limit: the rest wait for a later minute
		}

		const result = await sendTemplate(whatsapp, ticketMessage(row));

		if (result.ok) {
			await db
				.prepare(`UPDATE outbox SET status = 'sent', provider_id = ?2, last_error = NULL WHERE id = ?1`)
				.bind(row.id, result.id)
				.run();
			summary.sent++;
			continue;
		}

		if (result.kind === "hold") {
			// Not this message's fault: the attempt is handed back, and every
			// waiting message tries again in an hour.
			const [, held] = await db.batch([
				db
					.prepare(
						`UPDATE outbox SET status = 'pending', sent_at = NULL, attempts = attempts - 1, send_after = ?2, last_error = ?3
						  WHERE id = ?1`,
					)
					.bind(row.id, now + HOLD_MS, `${HELD} ${result.error}`),
				db
					.prepare(
						`UPDATE outbox SET send_after = ?1, last_error = ?2
						  WHERE channel = 'whatsapp' AND status = 'pending' AND send_after < ?1`,
					)
					.bind(now + HOLD_MS, `${HELD} ${result.error}`),
			]);
			summary.held += 1 + held.meta.changes;
			break;
		}

		const giveUp = result.kind === "fatal" || claimed.attempts >= WHATSAPP_MAX_ATTEMPTS;
		await db
			.prepare(`UPDATE outbox SET status = ?2, sent_at = NULL, send_after = ?3, last_error = ?4 WHERE id = ?1`)
			.bind(row.id, giveUp ? "failed" : "pending", now + (RETRY_DELAYS_MS[claimed.attempts - 1] ?? 0), result.error)
			.run();
		if (giveUp) summary.failed++;
		else summary.retrying++;
	}
	return summary;
}

/** WhatsApp messages sent or being sent in the 24 hours before `now` (an SQL parameter). */
function sentInDaySql(now: string): string {
	return `(SELECT COUNT(*) FROM outbox WHERE channel = 'whatsapp' AND status IN ('sent', 'sending') AND sent_at > ${now} - ${DAY_MS})`;
}

/** The template and its parameters for a Ticket or a Sweat Pass. Meta refuses line breaks and long runs of spaces in a parameter. */
export function ticketMessage(row: Pick<DueRow, "kind" | "name" | "phone" | "code" | "guestName">): TemplateMessage {
	const clean = (text: string) => text.replace(/\s+/g, " ").trim();
	const firstName = clean(row.name).split(" ")[0];
	if (row.kind === "sweat") return { to: row.phone, template: TEMPLATES.sweat, body: { first_name: firstName }, ticketCode: row.code };
	return row.kind === "plus_one"
		? { to: row.phone, template: TEMPLATES.plusOne, body: { first_name: firstName, guest_name: clean(row.guestName) }, ticketCode: row.code }
		: { to: row.phone, template: TEMPLATES.guest, body: { first_name: firstName }, ticketCode: row.code };
}
