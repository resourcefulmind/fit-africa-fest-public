import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { withPaystackFeeSql } from "../online/fee";
import { initialiseTransaction, paystackEmail, type PaystackConfig, type VerifiedTransaction } from "../online/paystack";
import { pastTakingsLimit, withinTakingsLimitSql } from "../online/takings";
import { roomAttachableSql } from "./changes";
import type { PaymentMethod } from "../sales/assisted-sale";
import { roomRefusal, type RoomRefusal } from "./rooms";

/**
 * Adding a room to a paid Registration after the fact (spec: Design >
 * Payment confirmation, room added later; Decisions > Accommodation), until
 * the Room Cut-off. Two ways: a Paystack link for the room price, which an
 * Admin (any Registration) or the Rep who sold it makes, or a Rep recording
 * the room as an Assisted Sale. Either way the room is attached by one
 * statement guarded by `roomAttachableSql`, so the Room Block and the Room
 * Cut-off decide at the moment of attaching.
 */

export type RoomPaymentResult =
	| { ok: true; reference: string; authorizationUrl: string; amountKobo: number }
	/** Not an Admin, and not the Rep who sold this Registration. */
	| { ok: false; reason: "forbidden" }
	/** No paid Registration with this id. */
	| { ok: false; reason: "not-found" }
	| { ok: false; reason: "has-room" }
	| RoomRefusal
	/** The room price would take Online Takings past the Paystack Starter limit (ADR 0003). */
	| { ok: false; reason: "takings-limit" }
	/** Paystack refused or could not be reached: no link, nothing to pay. */
	| { ok: false; reason: "unavailable" };

const ROOM_PRICE = `(SELECT room_price_kobo FROM settings WHERE id = 1)`;

/**
 * True, on `registrations`, when staff member `staff` (a parameter) may add
 * a room to the row: any active Admin, or the active Rep who sold it.
 */
function mayAddRoomSql(staff: string): string {
	return `EXISTS (SELECT 1 FROM staff st WHERE st.id = ${staff} AND st.active = 1
	                 AND (st.role = 'admin' OR (st.role = 'rep' AND st.id = registrations.rep_id)))`;
}

/**
 * Opens a Paystack Checkout for one room on a paid Registration, for the
 * staff member to send to the Guest. Each link is its own attempt with its
 * own reference, `ffa-<registration id>-<attempt>`, recorded in
 * `payment_attempts` with purpose `room` and the room price of the moment,
 * plus Paystack's fee (`fee.ts`).
 */
export async function startRoomPayment(
	db: D1Database,
	paystack: PaystackConfig,
	registrationId: string,
	staff: StaffMember,
	origin: string,
	now: number,
): Promise<RoomPaymentResult> {
	const [bumped, recorded] = await db.batch<{ email: string | null; phone: string }>([
		db
			.prepare(
				`UPDATE registrations SET payment_attempts = payment_attempts + 1
				  WHERE id = ?1 AND ${mayAddRoomSql("?2")} AND ${roomAttachableSql("?1", "?3")}
				    AND ${withinTakingsLimitSql(ROOM_PRICE, "?3")}
				 RETURNING guest_email AS email, guest_phone AS phone`,
			)
			.bind(registrationId, staff.id, now),
		db
			.prepare(
				`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, fee_kobo, created_at, purpose, created_by)
				 SELECT 'ffa-' || r.id || '-' || r.payment_attempts, r.id, r.payment_attempts,
				        ${withPaystackFeeSql("s.room_price_kobo")}, ${withPaystackFeeSql("s.room_price_kobo")} - s.room_price_kobo, ?2, 'room', ?3
				   FROM registrations r JOIN settings s ON s.id = 1
				  WHERE r.id = ?1 AND changes() > 0
				 RETURNING reference, amount_kobo AS amountKobo`,
			)
			.bind(registrationId, now, staff.id),
	]);
	const guest = bumped.results[0];
	const attempt = recorded.results[0] as unknown as { reference: string; amountKobo: number } | undefined;
	if (guest === undefined || attempt === undefined) return refusal(db, registrationId, staff, now);

	const result = await initialiseTransaction(paystack, {
		email: paystackEmail(guest.email, guest.phone),
		amountKobo: attempt.amountKobo,
		reference: attempt.reference,
		callbackUrl: `${origin}/register/done`,
		metadata: {
			registration_id: registrationId,
			purpose: "room",
			cancel_action: `${origin}/`,
			custom_fields: [
				{ display_name: "Booking reference", variable_name: "registration_id", value: registrationId },
				{ display_name: "For", variable_name: "purpose", value: "Room, night of 5 December" },
			],
		},
	});
	if (!result.ok) return { ok: false, reason: "unavailable" };
	await db.batch([
		db
			.prepare(`UPDATE payment_attempts SET authorization_url = ?2 WHERE reference = ?1 AND authorization_url IS NULL`)
			.bind(attempt.reference, result.authorizationUrl),
		auditAfter(db, {
			by: staff.id,
			action: "room.link_made",
			subject: "registration",
			subjectId: registrationId,
			detail: { reference: attempt.reference, amountKobo: attempt.amountKobo },
			now,
		}),
		// The Guest gets the link by email too when they gave an address; the
		// drain reads the address and the link when it sends.
		db
			.prepare(
				`INSERT INTO outbox (channel, payment_reference, template, status, attempts, send_after, created_at)
				 SELECT 'email', a.reference, 'room_link', 'pending', 0, ?2, ?2
				   FROM payment_attempts a JOIN registrations r ON r.id = a.registration_id
				  WHERE a.reference = ?1 AND r.guest_email IS NOT NULL
				    AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.payment_reference = a.reference)`,
			)
			.bind(attempt.reference, now),
	]);
	return { ok: true, reference: attempt.reference, authorizationUrl: result.authorizationUrl, amountKobo: attempt.amountKobo };
}

/** Why no room could be added, read after a refused write. Display only: the writes decide. */
async function refusal(
	db: D1Database,
	registrationId: string,
	staff: StaffMember,
	now: number,
): Promise<Extract<RoomPaymentResult, { ok: false }>> {
	const row = await db
		.prepare(
			`SELECT ${mayAddRoomSql("?2")} AS allowed, has_room AS hasRoom, ${ROOM_PRICE} AS priceKobo
			   FROM registrations WHERE id = ?1 AND status = 'paid'`,
		)
		.bind(registrationId, staff.id)
		.first<{ allowed: number; hasRoom: number; priceKobo: number | null }>();
	if (row === null) return { ok: false, reason: "not-found" };
	if (!row.allowed) return { ok: false, reason: "forbidden" };
	if (row.hasRoom) return { ok: false, reason: "has-room" };
	const rooms = await roomRefusal(db, now);
	if (rooms) return rooms;
	if (await pastTakingsLimit(db, row.priceKobo ?? 0, now)) return { ok: false, reason: "takings-limit" };
	return { ok: false, reason: "unavailable" };
}

/**
 * The batch that records a verified room payment (`tx`, already checked
 * against the room price of its link) and attaches the room to Registration
 * `id` in one statement guarded by `roomAttachableSql`: paid, no room yet,
 * before the Room Cut-off, and a room free in the Room Block at this moment.
 * The attach runs only while the payment is not yet recorded, so a replay
 * changes nothing. A payment that could not attach its room stays on the
 * refund list (`refundsDue`) and is logged as such.
 */
export function roomPaymentStatements(db: D1Database, id: string, tx: VerifiedTransaction, now: number): D1PreparedStatement[] {
	const recorded = `EXISTS (SELECT 1 FROM payments WHERE reference = ?3)`;
	return [
		db
			.prepare(
				`UPDATE registrations SET has_room = 1, room_reference = ?3
				  WHERE id = ?1 AND ${roomAttachableSql("?1", "?2")} AND NOT ${recorded}`,
			)
			.bind(id, now, tx.reference),
		auditAfter(db, {
			by: null,
			action: "room.paid",
			subject: "registration",
			subjectId: id,
			detail: { reference: tx.reference, amountKobo: tx.amount, channel: tx.channel },
			now,
		}),
		db
			.prepare(
				`INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, paystack_id, fees_kobo, verified_at, raw)
				 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
				 ON CONFLICT (reference) DO NOTHING`,
			)
			.bind(tx.reference, id, tx.amount, tx.currency, tx.channel, tx.id, tx.fees, now, JSON.stringify(tx.raw)),
		// Logged only when this batch recorded the payment and the room did not attach.
		auditAfter(db, {
			by: null,
			action: "room.needs_refund",
			subject: "registration",
			subjectId: id,
			detail: { reference: tx.reference, amountKobo: tx.amount },
			now,
			when: { sql: "NOT EXISTS (SELECT 1 FROM registrations WHERE id = ? AND room_reference = ?)", params: [id, tx.reference] },
		}),
	];
}

export interface RoomSaleInput {
	payment: PaymentMethod;
	/** Optional, up to 200 characters: e.g. which transfer it was. */
	note: string;
}

export type RoomSaleResult =
	| { ok: true }
	/** Not the staff member who sold this Registration's Ticket. */
	| { ok: false; reason: "forbidden" }
	| { ok: false; reason: "not-found" }
	| { ok: false; reason: "has-room" }
	| RoomRefusal
	| { ok: false; reason: "invalid"; fields: (keyof RoomSaleInput)[] };

/**
 * A Rep records a room added later to one of their own Assisted Sales, paid
 * to them in cash or by transfer (spec: Decisions > Assisted Sale money).
 * One UPDATE attaches the room and adds the room price to the sale's
 * `amount_due`, so the Rep's balance (`balanceSql`) owes it from the same
 * instant; it checks the seller, the Room Block and the Room Cut-off in its
 * WHERE, so a refused or repeated tap charges nothing.
 */
export async function recordRoomSale(
	db: D1Database,
	registrationId: string,
	input: RoomSaleInput,
	staff: StaffMember,
	now: number,
): Promise<RoomSaleResult> {
	const note = input.note.trim();
	const fields: (keyof RoomSaleInput)[] = [];
	if (input.payment !== "cash" && input.payment !== "transfer") fields.push("payment");
	if (note.length > 200) fields.push("note");
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };

	const [update] = await db.batch([
		db
			.prepare(
				`UPDATE registrations SET has_room = 1, amount_due = amount_due + ${ROOM_PRICE}
				  WHERE id = ?1 AND ${SOLD_BY("?2")} AND ${roomAttachableSql("?1", "?3")}`,
			)
			.bind(registrationId, staff.id, now),
		auditAfter(db, {
			by: staff.id,
			action: "room.sold",
			subject: "registration",
			subjectId: registrationId,
			detail: { payment: input.payment, note: note || null, amountKobo: await roomPrice(db) },
			now,
		}),
	]);
	if (update.meta.changes === 1) return { ok: true };

	// Nothing was written: say why. Display only.
	const row = await db
		.prepare(`SELECT ${SOLD_BY("?2")} AS mine, has_room AS hasRoom FROM registrations WHERE id = ?1 AND status = 'paid'`)
		.bind(registrationId, staff.id)
		.first<{ mine: number; hasRoom: number }>();
	if (row === null) return { ok: false, reason: "not-found" };
	if (!row.mine) return { ok: false, reason: "forbidden" };
	if (row.hasRoom) return { ok: false, reason: "has-room" };
	return (await roomRefusal(db, now)) ?? { ok: false, reason: "rooms-sold-out" };
}

/** True, on `registrations`, when the active staff member `staff` sold this Assisted Sale. */
const SOLD_BY = (staff: string) =>
	`(registrations.channel = 'assisted' AND registrations.rep_id = ${staff}
	  AND EXISTS (SELECT 1 FROM staff st WHERE st.id = ${staff} AND st.active = 1 AND st.role IN ('rep', 'admin')))`;

/** The room price now, for the audit entry only: the UPDATE reads it itself. */
async function roomPrice(db: D1Database): Promise<number | null> {
	return db.prepare(`SELECT room_price_kobo FROM settings WHERE id = 1`).first<number | null>("room_price_kobo");
}

/** A room link made for a Registration and not yet paid, as staff see it. */
export interface PendingRoomLink {
	reference: string;
	/** Paystack Checkout, for staff to send on WhatsApp. */
	url: string;
	amountKobo: number;
	createdAt: number;
	/** True when it was queued by email to the Guest too. */
	emailed: boolean;
}

/** The latest unpaid room link of a Registration without a room, or null. Display only. */
export async function pendingRoomLink(db: D1Database, registrationId: string): Promise<PendingRoomLink | null> {
	const row = await db
		.prepare(
			`SELECT a.reference, a.authorization_url AS url, a.amount_kobo AS amountKobo, a.created_at AS createdAt,
			        EXISTS (SELECT 1 FROM outbox o WHERE o.payment_reference = a.reference) AS emailed
			   FROM payment_attempts a JOIN registrations r ON r.id = a.registration_id
			  WHERE a.registration_id = ?1 AND a.purpose = 'room' AND a.authorization_url IS NOT NULL AND r.has_room = 0
			    AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.reference = a.reference)
			  ORDER BY a.attempt DESC LIMIT 1`,
		)
		.bind(registrationId)
		.first<Omit<PendingRoomLink, "emailed"> & { emailed: number }>();
	return row === null ? null : { ...row, emailed: row.emailed === 1 };
}
