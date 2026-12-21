import { normalisePhone } from "../phone";
import { amountDueKobo, amountDueSql, roomFitsSql, roomRefusal, type RoomRefusal } from "../rooms/rooms";
import { placesLeft, placesTakenSql } from "../sales/places";
import { readPlusOne, type PlusOne, type PlusOneField, type PlusOneInput } from "../sales/plus-one";
import { checkCode, discountKobo, promoterCodeSql, typedCode, type CodeRefusal } from "../promoters/promoters";
import { getSettings } from "../settings";
import { pastTakingsLimit, withinTakingsLimitSql } from "./takings";

/** How long a Hold keeps its Places while the Guest pays (spec: Decisions > Hold). */
export const HOLD_MS = 30 * 60 * 1000;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What a Guest types on the Register form. */
export interface RegisterInput {
	name: string;
	phone: string;
	/** Required online: Paystack needs it and the Tickets are emailed to it. */
	email: string;
	/** The unticked Mailing List box: true only when the Guest ticked it. */
	mailingList: boolean;
	plusOne: PlusOneInput | null;
	/** Accommodation: one room for the night of 5 December, on top of the Ticket. */
	room?: boolean;
	/** A Promoter Code as typed; blank or absent for none. */
	code?: string;
}

export type RegisterField = "name" | "phone" | "email" | PlusOneField;

export type HoldResult =
	| { ok: true; registrationId: string; amountKobo: number; holdExpiresAt: number; email: string }
	| { ok: false; reason: "sold-out" }
	/** Before `settings.sales_open_at`: checked in the same statement as the Places. */
	| { ok: false; reason: "not-open-yet" }
	/** A Plus-One needs a second Place and only one is free: the Guest alone would fit. */
	| { ok: false; reason: "one-place-left" }
	| RoomRefusal
	/** Online Takings plus this payment would pass the Paystack Starter limit: a Rep can still sell. */
	| { ok: false; reason: "takings-limit" }
	/** The Promoter Code is unknown, ended or switched off, or used up: nothing was written. */
	| CodeRefusal
	| { ok: false; reason: "invalid"; fields: RegisterField[] };

/**
 * Cleans and checks the Register form: the details ready to store, or the
 * fields to fix, in form order. The page runs it before Turnstile so a typo
 * does not spend the token; `createHold` runs it again before writing.
 */
export function readRegistration(input: RegisterInput):
	| { ok: true; name: string; phone: string; email: string; plusOne: PlusOne | null }
	| { ok: false; fields: RegisterField[] } {
	const name = input.name.trim();
	const phone = normalisePhone(input.phone);
	const email = input.email.trim().toLowerCase();
	const readPlus = input.plusOne ? readPlusOne(input.plusOne) : null;

	const fields: RegisterField[] = [];
	if (name.length === 0 || name.length > 100) fields.push("name");
	if (phone === null) fields.push("phone");
	if (!EMAIL.test(email) || email.length > 254) fields.push("email");
	if (readPlus && !readPlus.ok) fields.push(...readPlus.fields);
	if (phone === null || fields.length > 0 || (readPlus && !readPlus.ok)) return { ok: false, fields };
	return { ok: true, name, phone, email, plusOne: readPlus?.ok ? readPlus.plusOne : null };
}

/**
 * Holds Places for an online Registration while the Guest pays: one `held`
 * Registration, inserted by a single statement that takes its Places (two
 * with a Plus-One) only if they are free at that moment, so two Guests racing
 * for the last Place cannot both get it. No Ticket exists until the payment
 * is verified (`confirmPayment`).
 */
export async function createHold(db: D1Database, input: RegisterInput, now: number): Promise<HoldResult> {
	const read = readRegistration(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };
	const { name, phone, email, plusOne } = read;
	const registrationId = crypto.randomUUID();
	const holdExpiresAt = now + HOLD_MS;
	const mailingList = input.mailingList ? 1 : 0;
	const hasRoom = input.room ? 1 : 0;
	const code = typedCode(input.code);
	// The Ticket price less any Promoter Code's discount, plus the room price
	// if chosen: what Paystack must charge. The room is never discounted.
	const promoter = promoterCodeSql("?13", "?11");
	const amountDue = `(${amountDueSql("s", "?12")} - ${promoter.discount})`;

	const inserted = await db
		.prepare(
			`INSERT INTO registrations
			   (id, status, channel, guest_name, guest_phone, guest_email, has_plus_one,
			    plus_one_name, plus_one_phone, plus_one_email, amount_due, hold_expires_at,
			    mailing_list, mailing_list_at, mailing_list_source, created_at, has_room,
			    promoter_id, discount_kobo, ticket_kobo)
			 SELECT ?1, 'held', 'online', ?2, ?3, ?4, ?5,
			        ?6, ?7, ?8, ${amountDue}, ?9,
			        ?10, CASE WHEN ?10 = 1 THEN ?11 END, CASE WHEN ?10 = 1 THEN 'online' END, ?11, ?12,
			        ${promoter.columns}
			   FROM settings s
			   ${promoter.join}
			  WHERE s.id = 1
			    -- A code typed must be a real one with a slot free at this moment (ADR 0006).
			    AND ${promoter.usable}
			    AND ?11 >= s.sales_open_at
			    AND ${placesTakenSql("?11")} + 1 + ?5 <= s.capacity
			    AND ${roomFitsSql("s", "?12", "?11")}
			    -- Paystack Starter limit (#9): this amount must fit under ₦8,000,000.
			    AND ${withinTakingsLimitSql(amountDue, "?11")}
			 RETURNING amount_due AS amountKobo`,
		)
		.bind(
			registrationId,
			name,
			phone,
			email,
			plusOne ? 1 : 0,
			plusOne?.name ?? null,
			plusOne?.phone ?? null,
			plusOne?.email ?? null,
			holdExpiresAt,
			mailingList,
			now,
			hasRoom,
			code,
		)
		.first<{ amountKobo: number }>();

	if (inserted !== null) return { ok: true, registrationId, amountKobo: inserted.amountKobo, holdExpiresAt, email };
	// Display only, after the refusal: says why, never decides whether to write.
	const settings = await getSettings(db);
	if (now < settings.salesOpenAt) return { ok: false, reason: "not-open-yet" };
	// The code before the Places, so the Guest learns it is the code and can pay full price.
	const applied = code === null ? null : await checkCode(db, code, now);
	if (applied && !applied.ok) return applied;
	const off = applied ? discountKobo(settings.priceKobo, applied.percent) : 0;
	const left = await placesLeft(db, now);
	const placesFit = left >= 1 + (plusOne ? 1 : 0);
	if (hasRoom && placesFit) {
		const room = await roomRefusal(db, now);
		if (room) return room;
	}
	// The same total the INSERT checked: the Ticket price less any discount, plus the room price if chosen.
	if (placesFit && (await pastTakingsLimit(db, amountDueKobo(settings, hasRoom === 1) - off, now))) {
		return { ok: false, reason: "takings-limit" };
	}
	if (plusOne && left >= 1) return { ok: false, reason: "one-place-left" };
	return { ok: false, reason: "sold-out" };
}

/**
 * Marks every unpaid Hold whose 30 minutes are up as `expired`, for the
 * minute cron. Places stop counting a Hold the moment it passes its expiry
 * whether or not this has run; this makes the status say so, and logs each
 * one for the system. Returns how many Holds it expired.
 */
export async function expireHolds(db: D1Database, now: number): Promise<number> {
	const due = `status = 'held' AND hold_expires_at <= ?1`;
	const [, expired] = await db.batch([
		db
			.prepare(
				`INSERT INTO audit_log (at, actor_id, action, subject_type, subject_id, detail)
				 SELECT ?1, NULL, 'registration.hold_expired', 'registration', id, NULL FROM registrations WHERE ${due}`,
			)
			.bind(now),
		db.prepare(`UPDATE registrations SET status = 'expired' WHERE ${due}`).bind(now),
	]);
	return expired.meta.changes;
}
