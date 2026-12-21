import { sheetPhone } from "../admin/guest-list";
import { HOLD_MS } from "../online/hold";
import { pastTakingsLimit, withinTakingsLimitSql } from "../online/takings";
import { placesLeft, placesTakenSql } from "../sales/places";
import { getSettings } from "../settings";
import { squadOpenSql, squadsOpen } from "./open";
import { readSquad, SQUAD_SIZE, squadNameFreeSql, type SquadField, type SquadInput } from "./squad";

export type SquadHoldResult =
	/** `registrationId` is the Squad Lead's, which carries the Squad's payment; `amountKobo` is the Squad price, before Paystack's fee. */
	| { ok: true; squadId: string; registrationId: string; amountKobo: number; holdExpiresAt: number; email: string }
	/** Switched off, past `squads_end_at`, or before online sales open. */
	| { ok: false; reason: "squads-closed" }
	/** Another Squad that is paid or still inside its 30 minutes has this name, in some case. */
	| { ok: false; reason: "name-taken" }
	/** Online Takings plus this Squad's payment would pass the Paystack Starter limit (ADR 0003). */
	| { ok: false; reason: "takings-limit" }
	/** Fewer than 5 Places are free. */
	| { ok: false; reason: "sold-out"; placesLeft: number }
	/** Refused twice by a race whose reason had passed by the time it was read: nothing was written. */
	| { ok: false; reason: "try-again" }
	| { ok: false; reason: "invalid"; fields: SquadField[] };

/**
 * Starts a Squad (docs/specs/squads.md, Design > Starting a Squad): holds five
 * Places for 30 minutes as five `held` online Registrations, each at the
 * Squad share, with no Plus-One, room or Promoter Code, while the Squad Lead
 * pays. One batch: the `squads` row is inserted only if, at that moment,
 * Squads are open, the name is free, 5 Places are free and the payment fits
 * under the Paystack limit; the five Registrations insert only if that row
 * was written. So two Squads racing for the last 5 Places, or for one name,
 * cannot both get them. Members are inserted in form order, the Lead first,
 * so `rowid` keeps that order.
 */
export async function createSquadHold(db: D1Database, input: SquadInput, now: number, retried = false): Promise<SquadHoldResult> {
	const read = readSquad(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };
	const squadId = crypto.randomUUID();
	const holdExpiresAt = now + HOLD_MS;
	const people = [
		{ id: crypto.randomUUID(), name: read.lead.name, phone: read.lead.phone, email: read.lead.email, mailingList: read.lead.mailingList },
		...read.members.map((m) => ({ id: crypto.randomUUID(), name: m.name, phone: m.phone, email: m.email, mailingList: false })),
	];
	const lead = people[0];

	const [squad, leadRow] = await db.batch<{ share: number }>([
		db
			.prepare(
				`INSERT INTO squads (id, name, name_key, channel, created_at)
				 SELECT ?1, ?2, ?3, 'online', ?4
				   FROM settings s
				  WHERE s.id = 1
				    AND ${squadOpenSql("s", "?4")}
				    AND ${squadNameFreeSql("?3", "?4")}
				    AND ${placesTakenSql("?4")} + ${SQUAD_SIZE} <= s.capacity
				    -- Paystack Starter limit (#9): the whole Squad price, as one payment.
				    AND ${withinTakingsLimitSql("s.squad_price_kobo", "?4")}`,
			)
			.bind(squadId, read.squadName, read.nameKey, now),
		...people.map((p) =>
			db
				.prepare(
					`INSERT INTO registrations
					   (id, status, channel, guest_name, guest_phone, guest_email, has_plus_one, amount_due, hold_expires_at,
					    mailing_list, mailing_list_at, mailing_list_source, created_at, has_room,
					    promoter_id, discount_kobo, ticket_kobo, squad_id)
					 SELECT ?1, 'held', 'online', ?2, ?3, ?4, 0, s.squad_price_kobo / ${SQUAD_SIZE}, ?5,
					        ?6, CASE WHEN ?6 = 1 THEN ?7 END, CASE WHEN ?6 = 1 THEN 'online' END, ?7, 0,
					        NULL, 0, s.squad_price_kobo / ${SQUAD_SIZE}, ?8
					   FROM settings s
					  WHERE s.id = 1 AND EXISTS (SELECT 1 FROM squads WHERE id = ?8)
				 RETURNING amount_due AS share`,
				)
				.bind(p.id, p.name, p.phone, p.email, holdExpiresAt, p.mailingList ? 1 : 0, now, squadId),
		),
		db.prepare(`UPDATE squads SET lead_registration_id = ?2 WHERE id = ?1`).bind(squadId, lead.id),
	]);

	const share = leadRow.results[0]?.share;
	if (squad.meta.changes === 1 && share !== undefined) {
		return { ok: true, squadId, registrationId: lead.id, amountKobo: share * SQUAD_SIZE, holdExpiresAt, email: read.lead.email };
	}

	// Display only, after the refusal: says why, never decides whether to write.
	const settings = await getSettings(db);
	if (!squadsOpen(settings, now)) return { ok: false, reason: "squads-closed" };
	const free = await db.prepare(`SELECT ${squadNameFreeSql("?1", "?2")} AS free`).bind(read.nameKey, now).first<number>("free");
	if (free !== 1) return { ok: false, reason: "name-taken" };
	const available = await squadAvailability(db, now);
	if (!available.open && available.reason === "sold-out") return { ok: false, reason: "sold-out", placesLeft: available.placesLeft };
	if (!available.open && available.reason === "takings-limit") return { ok: false, reason: "takings-limit" };
	// Whatever refused the batch has passed (a Hold expired in between): try once more rather than give a reason that is no longer true.
	if (!retried) return createSquadHold(db, input, now, true);
	return { ok: false, reason: "try-again" };
}

export type SquadAvailability =
	| { open: true }
	| { open: false; reason: "squads-closed" }
	| { open: false; reason: "sold-out"; placesLeft: number }
	| { open: false; reason: "takings-limit" };

/**
 * Whether a new Squad can be started at `now`, for what Register and `/squad`
 * show: Squads open, 5 Places free, and the Squad's payment under the
 * Paystack limit. Display only: `createSquadHold` decides again in its write.
 */
export async function squadAvailability(db: D1Database, now: number): Promise<SquadAvailability> {
	const settings = await getSettings(db);
	if (!squadsOpen(settings, now)) return { open: false, reason: "squads-closed" };
	const left = await placesLeft(db, now);
	if (left < SQUAD_SIZE) return { open: false, reason: "sold-out", placesLeft: left };
	if (await pastTakingsLimit(db, settings.squadPriceKobo, now)) return { open: false, reason: "takings-limit" };
	return { open: true };
}

/**
 * The Squad price to point to from Home and the Programme, or null while a
 * Squad cannot be bought online: Paystack or the bot check is not set up on
 * this Worker (`configured`), or `squadAvailability` is closed. Display only,
 * like the Register card.
 */
export async function squadOnSalePrice(db: D1Database, configured: boolean, now: number): Promise<number | null> {
	if (!configured || !(await squadAvailability(db, now)).open) return null;
	return (await getSettings(db)).squadPriceKobo;
}

/**
 * For a Squad Lead back from Paystack without paying (`/squad?cancelled=1&ref=`):
 * lets the Squad's name and five Places go at once, rather than after the
 * 30 minutes, so the Lead can start again with the same name, and returns
 * what they typed to refill the form. Null when the reference is not an
 * unpaid Squad's. A payment that still arrives is a late payment, settled as
 * any other (`confirmPayment`).
 */
export async function releaseSquadHold(db: D1Database, reference: string, now: number): Promise<SquadInput | null> {
	const squad = `(SELECT r.squad_id FROM payment_attempts a JOIN registrations r ON r.id = a.registration_id
	                 WHERE a.reference = ?1 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.registration_id = r.id))`;
	const held = `squad_id = ${squad} AND status = 'held'`;
	const [, , typed] = await db.batch<{ squadName: string; name: string; phone: string; email: string | null; mailingList: number; lead: number }>([
		db
			.prepare(
				`INSERT INTO audit_log (at, actor_id, action, subject_type, subject_id, detail)
				 SELECT ?2, NULL, 'registration.hold_expired', 'registration', id, '{"leftPaystack":true}' FROM registrations WHERE ${held}`,
			)
			.bind(reference, now),
		db.prepare(`UPDATE registrations SET status = 'expired' WHERE ${held}`).bind(reference),
		db
			.prepare(
				`SELECT q.name AS squadName, r.guest_name AS name, r.guest_phone AS phone, r.guest_email AS email,
				        r.mailing_list AS mailingList, r.id = q.lead_registration_id AS lead
				   FROM registrations r JOIN squads q ON q.id = r.squad_id
				  WHERE r.squad_id = ${squad} AND r.status = 'expired'
				  ORDER BY lead DESC, r.rowid`,
			)
			.bind(reference),
	]);
	const [lead, ...members] = typed.results;
	if (lead === undefined || lead.lead !== 1 || members.length !== SQUAD_SIZE - 1) return null;
	return {
		squadName: lead.squadName,
		lead: { name: lead.name, phone: sheetPhone(lead.phone), email: lead.email ?? "", mailingList: lead.mailingList === 1 },
		members: members.map((m) => ({ name: m.name, phone: sheetPhone(m.phone), email: m.email ?? "" })),
	};
}
