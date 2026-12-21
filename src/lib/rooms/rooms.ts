/**
 * Accommodation (spec: Decisions > Accommodation): one room type at the
 * venue for the night of Saturday 5 December, at most one per Registration,
 * only with a Ticket. The Room Block, room price and Room Cut-off live in
 * `settings` and stay NULL until the hotel confirms them; with no room price
 * or no rooms in the block, rooms are simply not offered.
 *
 * As with Places, the room count is decided inside the statement that
 * writes, never in a read before it.
 */

/**
 * Rooms taken at instant `now` (an SQL parameter such as `?9`): one per
 * `paid` Registration with a room, and one per `held` Registration with a
 * room whose Hold has not expired. `except`, when given, is a parameter
 * naming a Registration to leave out (the one being paid or changed).
 */
export function roomsTakenSql(now: string, except?: string): string {
	return `(SELECT COUNT(*) FROM registrations rr
	          WHERE rr.has_room = 1 ${except ? `AND rr.id <> ${except}` : ""}
	            AND (rr.status = 'paid' OR (rr.status = 'held' AND rr.hold_expires_at > ${now})))`;
}

/**
 * True while rooms can be added at `now`, read from the settings row `s`:
 * a room price is set, the Room Block has rooms, and the Room Cut-off (the
 * first instant rooms are closed, as `change_deadline_at`) has not passed or
 * is not set yet.
 */
export function roomsOpenSql(s: string, now: string): string {
	return `(${s}.room_price_kobo IS NOT NULL AND COALESCE(${s}.room_block, 0) > 0
	         AND (${s}.room_cutoff_at IS NULL OR ${now} < ${s}.room_cutoff_at))`;
}

/**
 * The room part of a WHERE that creates a Registration: true when no room is
 * asked for (`hasRoom` is 0), otherwise only while rooms are open and one is
 * free. `s` is the settings row in the statement.
 */
export function roomFitsSql(s: string, hasRoom: string, now: string): string {
	return `(${hasRoom} = 0 OR (${roomsOpenSql(s, now)} AND ${roomsTakenSql(now)} + 1 <= ${s}.room_block))`;
}

/**
 * Why a room asked for was refused: the Room Block is all taken or held
 * (Rooms Sold Out), or rooms are not on offer (no price or block yet, or the
 * Room Cut-off has passed).
 */
export type RoomRefusal = { ok: false; reason: "rooms-sold-out" } | { ok: false; reason: "rooms-closed" };

export type RoomAvailability =
	/** No room price or no rooms in the Room Block yet: forms leave rooms out. */
	| { state: "not-offered" }
	/** The Room Cut-off has passed. */
	| { state: "closed"; priceKobo: number; cutoffAt: number }
	/** Rooms Sold Out: every room in the block is paid for or held. */
	| { state: "sold-out"; priceKobo: number; cutoffAt: number | null }
	| { state: "open"; priceKobo: number; left: number; cutoffAt: number | null };

/** Whether a room can be added at `now`, for display only: every write re-checks. */
export async function roomAvailability(db: D1Database, now: number): Promise<RoomAvailability> {
	const row = await db
		.prepare(
			`SELECT s.room_price_kobo AS priceKobo, s.room_block AS block, s.room_cutoff_at AS cutoffAt,
			        ${roomsTakenSql("?1")} AS taken
			   FROM settings s WHERE s.id = 1`,
		)
		.bind(now)
		.first<RoomSettingsRow>();
	return availabilityFrom(row, now);
}

/** The room settings and rooms taken (paid, or held while the Hold lasts), as read at `now`. */
export interface RoomSettingsRow {
	priceKobo: number | null;
	block: number | null;
	cutoffAt: number | null;
	taken: number;
}

/** The rule behind `roomAvailability`, for a row read elsewhere (the Admin dashboard's batch). */
export function availabilityFrom(row: RoomSettingsRow | null, now: number): RoomAvailability {
	if (row === null || row.priceKobo === null || !row.block) return { state: "not-offered" };
	const { priceKobo, cutoffAt } = row;
	if (cutoffAt !== null && now >= cutoffAt) return { state: "closed", priceKobo, cutoffAt };
	const left = row.block - row.taken;
	return left > 0 ? { state: "open", priceKobo, left, cutoffAt } : { state: "sold-out", priceKobo, cutoffAt };
}

/** Why a room was refused, read after a refused write; null when a room would have fit. Display only. */
export async function roomRefusal(db: D1Database, now: number): Promise<RoomRefusal | null> {
	const rooms = await roomAvailability(db, now);
	if (rooms.state === "open") return null;
	return { ok: false, reason: rooms.state === "sold-out" ? "rooms-sold-out" : "rooms-closed" };
}

/**
 * The room part of the WHERE that flips a Registration to `paid` when its
 * payment is verified (the row being updated is in scope, `id` and `now` are
 * parameters). True without a room. With one, its room must still fit in the
 * Room Block next to everyone else's, and a payment that arrives after the
 * Hold ended must also arrive before the Room Cut-off; a Hold paid in time
 * keeps the room it was given even if the cut-off passed meanwhile.
 */
export function roomKeptOnPaymentSql(id: string, now: string): string {
	return `(has_room = 0 OR (
	          ${roomsTakenSql(now, id)} + 1 <= COALESCE((SELECT room_block FROM settings WHERE id = 1), 0)
	          AND ((status = 'held' AND hold_expires_at > ${now})
	               OR COALESCE(${now} < (SELECT room_cutoff_at FROM settings WHERE id = 1), 1))))`;
}

/**
 * The whole amount a new Registration owes, as one SQL value: the Ticket
 * price from the settings row `s`, plus the room price when `hasRoom` is 1.
 * Every check on the amount (Paystack's, the Online Takings limit) uses this
 * same value.
 */
export function amountDueSql(s: string, hasRoom: string): string {
	return `(${s}.price_kobo + ${roomChargeSql(s, hasRoom)})`;
}

/** The same amount in JS from read settings, for display and for refusal messages only. */
export function amountDueKobo(settings: { priceKobo: number; roomPriceKobo: number | null }, room: boolean): number {
	return settings.priceKobo + (room ? (settings.roomPriceKobo ?? 0) : 0);
}

/** What the Registration owes for its room: the room price from `s` when `hasRoom` is 1. */
export function roomChargeSql(s: string, hasRoom: string): string {
	return `(CASE WHEN ${hasRoom} = 1 THEN ${s}.room_price_kobo ELSE 0 END)`;
}
