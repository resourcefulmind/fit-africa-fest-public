import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { queueTicketEmails } from "../outbox/email";
import { queueTicketWhatsapps } from "../outbox/whatsapp";
import { normalisePhone } from "../phone";
import { amountDueSql, roomFitsSql, roomRefusal, type RoomRefusal } from "../rooms/rooms";
import { checkCode, promoterCodeSql, typedCode, type CodeRefusal } from "../promoters/promoters";
import { freezePriceAfterPaid } from "../settings";
import { upgradeSweatPasses } from "../sweat/passes";
import { placesLeft, placesTakenSql } from "./places";
import { plusOneTicketInsert, readPlusOne, type PlusOneField, type PlusOneInput } from "./plus-one";
import { newTicketCode } from "./ticket-code";

export type PaymentMethod = "cash" | "transfer";

/** A sale id as the form makes it: `crypto.randomUUID()`. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What a Rep enters for an Assisted Sale, as typed. */
export interface SaleInput {
	/**
	 * The Registration id, made when the form was shown. Submitting the same
	 * form twice (a double tap on poor signal) records one sale, not two.
	 */
	saleId: string;
	repId: number;
	name: string;
	phone: string;
	/** Optional: empty when the Guest gave none. */
	email: string;
	payment: PaymentMethod;
	note: string;
	/** True only when the Guest said yes aloud to the Mailing List question. */
	mailingList: boolean;
	/** The Guest's one Plus-One, if they named one: a second Ticket and a second Place. */
	plusOne?: PlusOneInput | null;
	/** Accommodation: one room for the night of 5 December, paid to the Rep with the Ticket. */
	room?: boolean;
	/** A Promoter Code as the Rep typed it; blank or absent for none. */
	code?: string;
}

/** A form field a refused sale names: the Guest's own, or the Plus-One's. */
export type SaleField = Exclude<keyof SaleInput, "plusOne" | "room" | "code"> | PlusOneField;

export type SaleResult =
	| { ok: true; registrationId: string; ticketCode: string; plusOneTicketCode: string | null }
	| { ok: false; reason: "sold-out" }
	/** A Plus-One needs a second Place and only one is free: the Guest alone would fit. */
	| { ok: false; reason: "one-place-left" }
	| RoomRefusal
	/** The Promoter Code is unknown, ended or switched off, or used up: nothing was written. */
	| CodeRefusal
	| { ok: false; reason: "invalid"; fields: SaleField[] };

/**
 * Records an Assisted Sale: a `paid` Registration owed by the Rep, and the
 * Guest's Ticket, in one D1 batch. The Registration insert takes its Place
 * only if one is free in the same statement, so two Reps racing for the last
 * Place cannot both succeed.
 */
export async function recordAssistedSale(db: D1Database, input: SaleInput, now: number): Promise<SaleResult> {
	const name = input.name.trim();
	const phone = normalisePhone(input.phone);
	const email = input.email.trim().toLowerCase() || null;
	const note = input.note.trim() || null;
	const readPlus = input.plusOne ? readPlusOne(input.plusOne) : null;
	const plusOne = readPlus?.ok ? readPlus.plusOne : null;

	const fields: SaleField[] = [];
	if (!UUID.test(input.saleId)) fields.push("saleId");
	if (name.length === 0 || name.length > 100) fields.push("name");
	if (phone === null) fields.push("phone");
	if (email !== null && (!EMAIL.test(email) || email.length > 254)) fields.push("email");
	if (input.payment !== "cash" && input.payment !== "transfer") fields.push("payment");
	if (note !== null && note.length > 200) fields.push("note");
	if (readPlus && !readPlus.ok) fields.push(...readPlus.fields);
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };

	const registrationId = input.saleId;
	const ticketCode = newTicketCode();
	const plusOneTicketCode = plusOne ? newTicketCode() : null;
	const mailingList = input.mailingList ? 1 : 0;
	const hasRoom = input.room ? 1 : 0;
	const code = typedCode(input.code);
	// The Ticket price less any Promoter Code's discount, plus the room: what the Rep collects.
	const promoter = promoterCodeSql("?12", "?8");

	const [registration] = await db.batch([
		db
			.prepare(
				`INSERT INTO registrations
				   (id, status, channel, rep_id, guest_name, guest_phone, guest_email, has_plus_one, amount_due,
				    payment_method, payment_note, paid_at,
				    mailing_list, mailing_list_at, mailing_list_source, created_at, has_room,
				    promoter_id, discount_kobo, ticket_kobo)
				 SELECT ?1, 'paid', 'assisted', ?2, ?3, ?4, ?5, ?10, ${amountDueSql("s", "?11")} - ${promoter.discount},
				        ?6, ?7, ?8,
				        ?9, CASE WHEN ?9 = 1 THEN ?8 END, CASE WHEN ?9 = 1 THEN 'assisted' END, ?8, ?11,
				        ${promoter.columns}
				   FROM settings s
				   ${promoter.join}
				  WHERE s.id = 1
				    -- A code typed must be a real one with a slot free at this moment (ADR 0006).
				    AND ${promoter.usable}
				    AND NOT EXISTS (SELECT 1 FROM registrations WHERE id = ?1)
				    AND ${placesTakenSql("?8")} + 1 + ?10 <= s.capacity
				    AND ${roomFitsSql("s", "?11", "?8")}`,
			)
			.bind(registrationId, input.repId, name, phone, email, input.payment, note, now, mailingList, plusOne ? 1 : 0, hasRoom, code),
		// Logged only when the insert above wrote the sale, so a replay is not logged twice.
		auditAfter(db, {
			by: input.repId,
			action: "sale.recorded",
			subject: "registration",
			subjectId: registrationId,
			detail: { payment: input.payment, plusOne: plusOne !== null, room: hasRoom === 1, ...(code ? { code } : {}) },
			now,
		}),
		guestTicketInsert(db, registrationId, ticketCode, now),
		...(plusOne && plusOneTicketCode
			? [plusOneTicketInsert(db, registrationId, plusOne, plusOneTicketCode, now)]
			: []),
		// The first paid sale freezes the price, in this same transaction.
		...freezePriceAfterPaid(db, registrationId, input.repId, now),
		// Last, so it sees every Ticket this batch issued, the Plus-One's too.
		queueTicketEmails(db, registrationId, now),
		queueTicketWhatsapps(db, registrationId, now),
		upgradeSweatPasses(db, registrationId, now),
	]);

	if (registration.meta.changes === 1) return { ok: true, registrationId, ticketCode, plusOneTicketCode };

	// Nothing was written. Either this form was already submitted, or no Place was free.
	const earlier = await db
		.prepare(
			`SELECT r.rep_id AS repId, t.code, p.code AS plusOneCode FROM registrations r
			   LEFT JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest'
			   LEFT JOIN tickets p ON p.registration_id = r.id AND p.kind = 'plus_one'
			  WHERE r.id = ?1`,
		)
		.bind(registrationId)
		.first<{ repId: number | null; code: string | null; plusOneCode: string | null }>();
	if (earlier === null) {
		// Display only, after the refusal: says why, never decides whether to write.
		// The code first, so the Rep learns it is the code and can sell at full price.
		const applied = code === null ? null : await checkCode(db, code, now);
		if (applied && !applied.ok) return applied;
		const left = await placesLeft(db, now);
		if (hasRoom && left >= 1 + (plusOne ? 1 : 0)) return (await roomRefusal(db, now)) ?? { ok: false, reason: "sold-out" };
		if (plusOne && left >= 1) return { ok: false, reason: "one-place-left" };
		return { ok: false, reason: "sold-out" };
	}
	if (earlier.repId !== input.repId || earlier.code === null) return { ok: false, reason: "invalid", fields: ["saleId"] };
	return { ok: true, registrationId, ticketCode: earlier.code, plusOneTicketCode: earlier.plusOneCode };
}

/**
 * Issues the Guest Ticket `code` for `registrationId` once it is paid, and
 * only if it has none yet: for the batch that records the sale.
 */
export function guestTicketInsert(db: D1Database, registrationId: string, code: string, now: number): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
			 SELECT ?1, r.id, 'guest', r.guest_name, r.guest_phone, r.guest_email, ?2, ?3
			   FROM registrations r
			  WHERE r.id = ?4 AND r.status = 'paid'
			    AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.registration_id = r.id AND t.kind = 'guest')`,
		)
		.bind(crypto.randomUUID(), code, now, registrationId);
}

/** An Assisted Sale as its Rep (or an Admin) sees it. */
export interface Sale {
	registrationId: string;
	status: "held" | "paid" | "expired" | "needs_refund" | "cancelled";
	channel: "online" | "assisted";
	repId: number | null;
	guestName: string;
	guestPhone: string;
	guestEmail: string | null;
	payment: PaymentMethod | null;
	note: string | null;
	amountKobo: number;
	mailingList: boolean;
	paidAt: number | null;
	ticketCode: string | null;
	/** The Plus-One and their own Ticket, or null when the Guest named none. */
	plusOne: { name: string; phone: string | null; email: string | null; ticketCode: string } | null;
	/** Accommodation: a room for the night of 5 December. */
	room: boolean;
	/** Set once an Admin cancelled the Registration for a refund: when, who and their note. */
	cancellation: { at: number; byName: string; note: string } | null;
	/** For a Committee Guest (ADR 0008), the committee member who brings them; otherwise null. */
	committee: string | null;
}

interface SaleRow extends Omit<Sale, "mailingList" | "plusOne" | "room" | "cancellation"> {
	mailingList: number;
	room: number;
	cancelledAt: number | null;
	cancelledByName: string | null;
	cancelNote: string | null;
	plusOneName: string | null;
	plusOnePhone: string | null;
	plusOneEmail: string | null;
	plusOneTicketCode: string | null;
}

/**
 * One sale with its Guest Ticket code, or null when it does not exist or
 * `staff` may not see it: a Rep sees only their own sales, an Admin sees all.
 */
export async function saleFor(db: D1Database, registrationId: string, staff: StaffMember): Promise<Sale | null> {
	const row = await db
		.prepare(
			`SELECT r.id AS registrationId, r.status, r.channel, r.rep_id AS repId,
			        r.guest_name AS guestName, r.guest_phone AS guestPhone, r.guest_email AS guestEmail,
			        r.payment_method AS payment, r.payment_note AS note, r.amount_due AS amountKobo,
			        r.mailing_list AS mailingList, r.paid_at AS paidAt, t.code AS ticketCode, r.has_room AS room,
			        p.name AS plusOneName, p.phone AS plusOnePhone, p.email AS plusOneEmail, p.code AS plusOneTicketCode,
			        r.cancelled_at AS cancelledAt, c.name AS cancelledByName, r.cancel_note AS cancelNote,
			        (SELECT ci.member_name FROM committee_issues ci WHERE ci.id = r.committee_issue_id) AS committee
			   FROM registrations r
			   LEFT JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest'
			   LEFT JOIN tickets p ON p.registration_id = r.id AND p.kind = 'plus_one'
			   LEFT JOIN staff c ON c.id = r.cancelled_by
			  WHERE r.id = ?1 AND (?2 = 'admin' OR r.rep_id = ?3)`,
		)
		.bind(registrationId, staff.role, staff.id)
		.first<SaleRow>();
	if (row === null) return null;
	const { plusOneName, plusOnePhone, plusOneEmail, plusOneTicketCode, cancelledAt, cancelledByName, cancelNote, ...rest } = row;
	return {
		...rest,
		mailingList: row.mailingList === 1,
		room: row.room === 1,
		cancellation: cancelledAt === null ? null : { at: cancelledAt, byName: cancelledByName ?? "", note: cancelNote ?? "" },
		plusOne:
			plusOneName !== null && plusOneTicketCode !== null
				? { name: plusOneName, phone: plusOnePhone, email: plusOneEmail, ticketCode: plusOneTicketCode }
				: null,
	};
}
