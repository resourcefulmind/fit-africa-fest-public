import { auditAfter } from "../audit";
import { normalisePhone } from "../phone";
import { isTicketCode } from "./ticket-code";
import { ownMailingListSql } from "./tickets";

/** The Plus-One as typed on a form: name and phone required, email optional (empty when none). */
export interface PlusOneInput {
	name: string;
	phone: string;
	email: string;
}

/** A Plus-One ready to store: name trimmed, phone in international digits, email lower-cased or null. */
export interface PlusOne {
	name: string;
	phone: string;
	email: string | null;
}

/** The form fields a refusal can name, in form order. */
export type PlusOneField = "plusOneName" | "plusOnePhone" | "plusOneEmail";

// The same rules as the Guest's own fields.
export const EMAIL =/^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Cleans and checks a typed Plus-One: the Plus-One ready to store, or the fields to fix. */
export function readPlusOne(input: PlusOneInput): { ok: true; plusOne: PlusOne } | { ok: false; fields: PlusOneField[] } {
	const name = input.name.trim();
	const phone = normalisePhone(input.phone);
	const email = input.email.trim().toLowerCase() || null;

	const fields: PlusOneField[] = [];
	if (name.length === 0 || name.length > 100) fields.push("plusOneName");
	if (phone === null) fields.push("plusOnePhone");
	if (email !== null && (!EMAIL.test(email) || email.length > 254)) fields.push("plusOneEmail");
	if (phone === null || fields.length > 0) return { ok: false, fields };
	return { ok: true, plusOne: { name, phone, email } };
}

/**
 * The statement that issues the Plus-One's Ticket on Registration
 * `registrationId`, for the same batch that makes the Registration paid.
 * It writes only when that Registration is paid, named a Plus-One and has no
 * Plus-One Ticket yet, so a replayed batch never issues a second one.
 */
export function plusOneTicketInsert(
	db: D1Database,
	registrationId: string,
	plusOne: PlusOne,
	code: string,
	now: number,
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
			 SELECT ?1, r.id, 'plus_one', ?2, ?3, ?4, ?5, ?6
			   FROM registrations r
			  WHERE r.id = ?7 AND r.status = 'paid' AND r.has_plus_one = 1
			    AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.registration_id = r.id AND t.kind = 'plus_one')`,
		)
		.bind(crypto.randomUUID(), plusOne.name, plusOne.phone, plusOne.email, code, now, registrationId);
}

/**
 * The Plus-One's own Mailing List answer, given on their Ticket page: the
 * holder of the Ticket link is the Plus-One, so it is their consent, not the
 * Guest's. A Squad member other than the Squad Lead answers here the same
 * way, since the Lead's box covered only the Lead. Joining records when and
 * where (`ticket_page`) and keeps the first time on a repeat; leaving clears
 * all three. Any other Guest's Ticket, the Lead's included, has no such
 * choice here (their answer lives on the Registration), so it is `not-found`
 * like an unknown code.
 */
export async function setPlusOneMailingList(
	db: D1Database,
	code: string,
	join: boolean,
	now: number,
): Promise<"joined" | "left" | "not-found"> {
	if (!isTicketCode(code)) return "not-found";
	const [updated] = await db.batch<{ yes: number }>([
		db
			.prepare(
				`UPDATE tickets
				    SET mailing_list = ?2,
				        mailing_list_at = CASE WHEN ?2 = 0 THEN NULL ELSE COALESCE(mailing_list_at, ?3) END,
				        mailing_list_source = CASE WHEN ?2 = 0 THEN NULL ELSE 'ticket_page' END
				  WHERE code = ?1
				    AND EXISTS (SELECT 1 FROM registrations r WHERE r.id = tickets.registration_id AND r.status = 'paid'
				                  AND ${ownMailingListSql("tickets", "r")})
				  RETURNING mailing_list AS yes`,
			)
			.bind(code, join ? 1 : 0, now),
		// The person holding the link is not staff, so the actor is null.
		auditAfter(db, {
			by: null,
			action: "ticket.mailing_list_changed",
			subject: "ticket",
			subjectId: { sql: "(SELECT id FROM tickets WHERE code = ?)", params: [code] },
			detail: { mailingList: join },
			now,
		}),
	]);
	const row = updated.results[0];
	if (row === undefined) return "not-found";
	return row.yes === 1 ? "joined" : "left";
}
