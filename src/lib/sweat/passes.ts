import { csvCell, sheetPhone } from "../admin/guest-list";
import { THE_SWEAT } from "../event";
import { normalisePhone } from "../phone";
import { promoterCodeUsableSql, typedCode } from "../promoters/promoters";
import { isTicketCode, newTicketCode } from "../sales/ticket-code";

/**
 * Sweat Passes (#43; docs/specs/sweat-pass.md, ADR 0005): free entry to The
 * Sweat for one named person, of any age, kept apart from Tickets. A
 * parent or guardian signs up a child under 18 with their own phone and
 * email. Each new pass queues its email and WhatsApp message, which the
 * drains send after every waiting paid message.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A repeat sign-up resends the pass at most this often, so typing a number again cannot spend the email quota. */
export const RESEND_EVERY_MS = 60 * 60_000;

export interface SweatPassInput {
	name: string;
	phone: string;
	email: string;
	/** Ticked by a parent or guardian signing up someone under 18. */
	forMinor: boolean;
	mailingList: boolean;
	/** The Promoter Code from the link the person came through; blank or absent for none. */
	code?: string;
}

export type SweatPassField = "name" | "phone" | "email";

export type SweatPassResult =
	| { ok: true; code: string }
	| { ok: false; reason: "invalid"; fields: SweatPassField[] }
	/** This adult's phone or email, or this guardian's child, already has a pass: it was sent again to `maskedEmail`. */
	| { ok: false; reason: "already-has-one"; maskedEmail: string }
	/** The Sweat has ended. */
	| { ok: false; reason: "closed" };

/** Whether Sweat Passes can be signed up for at `now`: from launch until The Sweat ends. */
export function sweatPassesOpen(now: number): boolean {
	return now < THE_SWEAT.endsAt;
}

export function readSweatPass(
	input: SweatPassInput,
): { ok: true; name: string; phone: string; email: string } | { ok: false; fields: SweatPassField[] } {
	const name = input.name.trim().replace(/\s+/g, " ");
	const phone = normalisePhone(input.phone);
	const email = input.email.trim().toLowerCase();
	const fields: SweatPassField[] = [];
	if (name.length === 0 || name.length > 100) fields.push("name");
	if (phone === null) fields.push("phone");
	if (!EMAIL.test(email) || email.length > 254) fields.push("email");
	if (fields.length > 0 || phone === null) return { ok: false, fields };
	return { ok: true, name, phone, email };
}

/**
 * Creates a Sweat Pass and queues its email and WhatsApp message, in one
 * batch. The unique indexes decide a repeat: an adult's phone or email, or a
 * guardian's phone with the same child's name. A repeat is never shown, since
 * anyone can type a phone number; its pass is emailed again instead, at most
 * hourly, and only a masked address is returned.
 */
export async function createSweatPass(db: D1Database, input: SweatPassInput, now: number): Promise<SweatPassResult> {
	if (!sweatPassesOpen(now)) return { ok: false, reason: "closed" };
	const read = readSweatPass(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };
	const { name, phone, email } = read;
	const forMinor = input.forMinor ? 1 : 0;
	const mailingList = input.mailingList ? 1 : 0;

	for (let attempt = 0; attempt < 3; attempt++) {
		const id = crypto.randomUUID();
		const code = newTicketCode();
		const [inserted] = await db.batch<{ code: string }>([
			db
				.prepare(
					`INSERT INTO sweat_passes (id, code, name, phone, email, for_minor, mailing_list, mailing_list_at, created_at, promoter_id)
					 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, CASE WHEN ?7 = 1 THEN ?8 END, ?8,
					        -- Any known code, ended or not, and no limit: free passes earn no commission.
					        (SELECT id FROM promoters WHERE code = ?9)
					  WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE code = ?2)
					 ON CONFLICT DO NOTHING
					 RETURNING code`,
				)
				.bind(id, code, name, phone, email, forMinor, mailingList, now, typedCode(input.code)),
			...queueSweatPassMessages(db, `SELECT id FROM sweat_passes WHERE id = ?1`, [id], now, ["email", "whatsapp"]),
		]);
		if (inserted.results.length > 0) return { ok: true, code };

		const existing = await existingPass(db, { phone, email, name, forMinor });
		if (existing !== null) {
			await db.batch(
				queueSweatPassMessages(
					db,
					`SELECT id FROM sweat_passes WHERE id = ?1
					    AND NOT EXISTS (SELECT 1 FROM outbox WHERE sweat_pass_id = ?1 AND channel = 'email' AND created_at > ?2)`,
					[existing.id, now - RESEND_EVERY_MS],
					now,
					["email"],
				),
			);
			return { ok: false, reason: "already-has-one", maskedEmail: maskEmail(existing.email) };
		}
		// Otherwise the code was a Ticket's, or another pass's: draw again.
	}
	throw new Error("could not draw a free Sweat Pass code");
}

/** The pass a refused sign-up collided with: the same adult, or the same guardian's same child. */
async function existingPass(
	db: D1Database,
	who: { phone: string; email: string; name: string; forMinor: number },
): Promise<{ id: string; email: string } | null> {
	return who.forMinor === 1
		? db
				.prepare(`SELECT id, email FROM sweat_passes WHERE for_minor = 1 AND phone = ?1 AND name = ?2 COLLATE NOCASE`)
				.bind(who.phone, who.name)
				.first<{ id: string; email: string }>()
		: db
				.prepare(`SELECT id, email FROM sweat_passes WHERE for_minor = 0 AND (phone = ?1 OR email = ?2) ORDER BY phone = ?1 DESC LIMIT 1`)
				.bind(who.phone, who.email)
				.first<{ id: string; email: string }>();
}

/**
 * Statements that queue a Sweat Pass's messages for every pass id `passIds`
 * selects (an SQL query whose parameters `params` are bound first, then `now`).
 */
function queueSweatPassMessages(
	db: D1Database,
	passIds: string,
	params: unknown[],
	now: number,
	channels: ("email" | "whatsapp")[],
): D1PreparedStatement[] {
	const at = `?${params.length + 1}`;
	return channels.map((channel) =>
		db
			.prepare(
				`INSERT INTO outbox (channel, sweat_pass_id, template, status, attempts, send_after, created_at)
				 SELECT '${channel}', id, 'sweat_pass', 'pending', 0, ${at}, ${at} FROM (${passIds})`,
			)
			.bind(...params, now),
	);
}

/** "bisi@example.com" as "b•••@example.com": enough for its owner to recognise, too little for anyone else. */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf("@");
	if (at < 1) return "your email";
	return `${email[0]}•••${email.slice(at)}`;
}

/** What the pass page shows: never the phone or email. */
export interface PublicSweatPass {
	code: string;
	name: string;
	forMinor: boolean;
	status: "active" | "upgraded";
	/** Once upgraded: the holder's own Ticket, which replaces the pass. */
	ticketCode: string | null;
}

/**
 * The code of the Ticket that replaced Sweat Pass `sp`, or NULL. A pass reads
 * as upgraded only while the Registration that upgraded it is still paid: if
 * an Admin later cancels that Registration, the pass is the holder's way into
 * The Sweat again.
 */
export const UPGRADED_TICKET_SQL = `(SELECT t.code FROM tickets t JOIN registrations r ON r.id = t.registration_id
	  WHERE t.registration_id = sp.upgraded_registration_id AND t.phone = sp.phone AND r.status = 'paid'
	  ORDER BY t.kind = 'guest' DESC LIMIT 1)`;

/**
 * Whether Sweat Pass `sp` is upgraded by the rule in `UPGRADED_TICKET_SQL`, for counting every pass:
 * a pass never upgraded skips the Ticket lookup, as `tickets` has no index on `registration_id`.
 */
export const IS_UPGRADED_SQL = `(sp.upgraded_registration_id IS NOT NULL AND ${UPGRADED_TICKET_SQL} IS NOT NULL)`;

/** A Sweat Pass by its code, upgraded by the rule in `UPGRADED_TICKET_SQL`. */
export async function sweatPassByCode(db: D1Database, code: string): Promise<PublicSweatPass | null> {
	if (!isTicketCode(code)) return null;
	const row = await db
		.prepare(`SELECT sp.code, sp.name, sp.for_minor AS forMinor, ${UPGRADED_TICKET_SQL} AS ticketCode FROM sweat_passes sp WHERE sp.code = ?1`)
		.bind(code)
		.first<{ code: string; name: string; forMinor: number; ticketCode: string | null }>();
	if (row === null) return null;
	return { ...row, forMinor: row.forMinor === 1, status: row.ticketCode === null ? "active" : "upgraded" };
}

/**
 * The Upgrade (#44): once a Registration is paid, online or as an Assisted
 * Sale, every active adult Sweat Pass whose phone is one of its Tickets' is
 * replaced by that Ticket. Append after the statements that issue the
 * Tickets, in the batch that marks the Registration paid, so it matches only
 * Tickets that exist; the drains then drop the pass's waiting messages.
 */
export function upgradeSweatPasses(db: D1Database, registrationId: string, now: number): D1PreparedStatement {
	return db
		.prepare(
			`UPDATE sweat_passes SET status = 'upgraded', upgraded_registration_id = ?1, upgraded_at = ?2
			  WHERE status = 'active' AND for_minor = 0
			    AND phone IN (SELECT phone FROM tickets WHERE registration_id = ?1 AND phone IS NOT NULL)`,
		)
		.bind(registrationId, now);
}

/**
 * What "I'm in for the rave" fills in on Register: an active adult pass's
 * holder, and the Promoter Code they came through while it is still usable
 * at `now`, so the Promoter gets the credit; or null.
 */
export async function sweatPassForUpgrade(
	db: D1Database,
	code: string,
	now: number,
): Promise<{ name: string; phone: string; email: string; promoterCode: string | null } | null> {
	if (!isTicketCode(code)) return null;
	const row = await db
		.prepare(
			`SELECT sp.name, sp.phone, sp.email, CASE WHEN ${promoterCodeUsableSql("p", "?2")} THEN p.code END AS promoterCode
			   FROM sweat_passes sp LEFT JOIN promoters p ON p.id = sp.promoter_id
			  WHERE sp.code = ?1 AND sp.status = 'active' AND sp.for_minor = 0`,
		)
		.bind(code, now)
		.first<{ name: string; phone: string; email: string; promoterCode: string | null }>();
	return row && { ...row, phone: sheetPhone(row.phone) };
}

const CSV_HEADER = ["Name", "Phone", "Email", "Under 18", "Status", "Mailing List", "Signed up (Lagos time)"];

const SIGNED_UP = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Africa/Lagos",
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/** Every Sweat Pass as CSV, oldest first, the way the guest list is: UTF-8 with a byte-order mark, CRLF lines, formula-safe cells. */
export async function sweatPassesCsv(db: D1Database): Promise<string> {
	const { results } = await db
		// Upgraded by the Door's rule, as the dashboard counts it, not the stored `status`.
		.prepare(
			`SELECT sp.name, sp.phone, sp.email, sp.for_minor AS forMinor, ${IS_UPGRADED_SQL} AS upgraded, sp.mailing_list AS mailingList,
			        sp.created_at AS createdAt
			   FROM sweat_passes sp ORDER BY sp.created_at, sp.id`,
		)
		.all<{ name: string; phone: string; email: string; forMinor: number; upgraded: number; mailingList: number; createdAt: number }>();
	const rows = results.map((p) => [
		p.name,
		sheetPhone(p.phone),
		p.email,
		p.forMinor === 1 ? "Yes (signed up by a parent or guardian)" : "No",
		p.upgraded === 1 ? "Upgraded to a Ticket" : "Free Workout Pass",
		p.mailingList === 1 ? "Yes" : "No",
		SIGNED_UP.format(p.createdAt),
	]);
	return `\uFEFF${[CSV_HEADER, ...rows].map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** The Admin dashboard's line: how many Sweat Passes there are, and how many were upgraded. */
// Upgraded by the Door's rule, not the stored `status`, which stays 'upgraded' after the Ticket is cancelled or its phone changes.
export const SWEAT_PASS_COUNTS_SQL = `SELECT COUNT(*) AS passes, COALESCE(SUM(${IS_UPGRADED_SQL}), 0) AS upgraded FROM sweat_passes sp`;
