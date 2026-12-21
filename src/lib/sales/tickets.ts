import { isTicketCode } from "./ticket-code";

export type TicketKind = "guest" | "plus_one";

/** What the public Ticket page may show: never the phone or email. */
export interface PublicTicket {
	code: string;
	kind: TicketKind;
	name: string;
	/**
	 * The holder's own Mailing List answer, which they give on this page: a
	 * Plus-One's, or a Squad member's other than the Squad Lead's. Null on
	 * any other Guest's Ticket: that Guest answers at Registration.
	 */
	mailingList: boolean | null;
	/** Accommodation: the Registration has a room booked, shared by the Guest and their Plus-One. */
	room: boolean;
	/** What the Guest paid for their Ticket with a Promoter Code; null without one, and always on a Plus-One's Ticket. */
	paidWithCode: PaidWithCode | null;
	/** The name of the Squad this Ticket's Guest belongs to, as it is now; null outside a Squad. */
	squad: string | null;
}

/** "Paid ₦45,000 with code EKORUN": the Ticket price less the discount, never the room. */
export interface PaidWithCode {
	kobo: number;
	code: string;
}

/**
 * The Ticket money and code for Ticket `t` of Registration `r` (aliases) as
 * two SQL columns, `paidKobo` and `paidCode`, NULL unless it is the Guest's
 * Ticket on a code: what the Ticket cost when the Registration was made.
 */
export function paidWithCodeSql(t: string, r: string): string {
	return `CASE WHEN ${t}.kind = 'guest' AND ${r}.promoter_id IS NOT NULL
	             THEN ${r}.ticket_kobo END AS paidKobo,
	        CASE WHEN ${t}.kind = 'guest' THEN (SELECT code FROM promoters WHERE id = ${r}.promoter_id) END AS paidCode`;
}

/** The name of Registration `r`'s (alias) Squad as it is now, as the SQL column `squad`: NULL outside a Squad. */
export function squadNameSql(r: string): string {
	return `(SELECT name FROM squads WHERE id = ${r}.squad_id) AS squad`;
}

/** The two columns as the object the page and email show, or null. */
export function toPaidWithCode(row: { paidKobo: number | null; paidCode: string | null }): PaidWithCode | null {
	return row.paidKobo !== null && row.paidCode !== null ? { kobo: row.paidKobo, code: row.paidCode } : null;
}

/**
 * True (as SQL) when Ticket `t` of Registration `r` (aliases) holds its own
 * Mailing List answer, given on its Ticket page: a Plus-One's, or a Squad
 * member's other than the Squad Lead's (docs/specs/squads.md, Decisions >
 * Mailing List). Every other Guest answered at Registration.
 */
export function ownMailingListSql(t: string, r: string): string {
	return `(${t}.kind = 'plus_one'
	         OR (${t}.kind = 'guest' AND EXISTS (SELECT 1 FROM squads s WHERE s.id = ${r}.squad_id AND s.lead_registration_id <> ${r}.id)))`;
}

/**
 * The Ticket behind `/t/<code>`, or null for an unknown or malformed code,
 * or one whose Registration an Admin cancelled (see `isCancelledTicket`).
 */
export async function ticketByCode(db: D1Database, code: string): Promise<PublicTicket | null> {
	if (!isTicketCode(code)) return null;
	const row = await db
		.prepare(
			`SELECT t.code, t.kind, t.name, CASE WHEN ${ownMailingListSql("t", "r")} THEN t.mailing_list END AS mailingList, r.has_room AS room, ${paidWithCodeSql("t", "r")}, ${squadNameSql("r")}
			   FROM tickets t JOIN registrations r ON r.id = t.registration_id
			  WHERE t.code = ?1 AND r.status = 'paid'`,
		)
		.bind(code)
		.first<
			Omit<PublicTicket, "mailingList" | "room" | "paidWithCode"> & { mailingList: number | null; room: number; paidKobo: number | null; paidCode: string | null }
		>();
	if (row === null) return null;
	const { paidKobo, paidCode, ...ticket } = row;
	return {
		...ticket,
		mailingList: row.mailingList === null ? null : row.mailingList === 1,
		room: row.room === 1,
		paidWithCode: toPaidWithCode({ paidKobo, paidCode }),
	};
}

/** True when `code` is a Ticket whose Registration an Admin cancelled, so its page can say so. */
export async function isCancelledTicket(db: D1Database, code: string): Promise<boolean> {
	if (!isTicketCode(code)) return false;
	const row = await db
		.prepare(
			`SELECT 1 AS yes FROM tickets t JOIN registrations r ON r.id = t.registration_id
			  WHERE t.code = ?1 AND r.status = 'cancelled'`,
		)
		.bind(code)
		.first<{ yes: number }>();
	return row !== null;
}
