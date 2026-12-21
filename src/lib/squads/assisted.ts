import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { queueTicketEmails } from "../outbox/email";
import { queueTicketWhatsapps } from "../outbox/whatsapp";
import { guestTicketInsert, UUID, type PaymentMethod } from "../sales/assisted-sale";
import { placesLeft, placesTakenSql } from "../sales/places";
import { newTicketCode } from "../sales/ticket-code";
import { freezePriceAfterPaid, getSettings } from "../settings";
import { upgradeSweatPasses } from "../sweat/passes";
import { squadOpenSql, squadsOpen } from "./open";
import { freezeSquadPriceAfterPaid } from "./settings";
import { readSquad, SQUAD_SIZE, squadNameFreeSql, type SquadField, type SquadInput } from "./squad";

/** What a Rep enters for a Squad paid to them in cash or by transfer. */
export interface AssistedSquadInput {
	/**
	 * The Squad's id, made when the form was shown. Submitting the same form
	 * twice (a double tap on poor signal) records one Squad, not two.
	 */
	saleId: string;
	repId: number;
	payment: PaymentMethod;
	note: string;
	/** The same fields as `/squad`. */
	squad: SquadInput;
}

/** A form field a refused Squad names: the Squad form's own, or the sale's. */
export type AssistedSquadField = SquadField | "saleId" | "payment" | "note";

export type AssistedSquadResult =
	| { ok: true; squadId: string }
	/** Switched off, past `squads_end_at`, or before online sales open. */
	| { ok: false; reason: "squads-closed" }
	/** Another Squad that is paid or still inside its 30 minutes has this name, in some case. */
	| { ok: false; reason: "name-taken" }
	/** Fewer than 5 Places are free. */
	| { ok: false; reason: "sold-out"; placesLeft: number }
	| { ok: false; reason: "invalid"; fields: AssistedSquadField[] };

/**
 * Records a Squad as an Assisted Sale (docs/specs/squads.md, Design > Assisted
 * Sale): five `paid` Registrations owed by the Rep, each at the Squad share,
 * with a Guest Ticket each, and no Hold, Paystack fee, Plus-One, room or
 * Promoter Code. One batch, as `createSquadHold`: the `squads` row is inserted
 * only if, at that moment, Squads are open, the name is free and 5 Places are
 * free; the five Registrations insert only if that row was written. So two
 * Reps racing for the last 5 Places, or for one name, cannot both record. The
 * Lead is inserted first, so `rowid` keeps form order.
 */
export async function recordAssistedSquad(db: D1Database, input: AssistedSquadInput, now: number): Promise<AssistedSquadResult> {
	const read = readSquad(input.squad);
	const note = input.note.trim() || null;
	const fields: AssistedSquadField[] = [];
	if (!UUID.test(input.saleId)) fields.push("saleId");
	if (!read.ok) fields.push(...read.fields);
	if (input.payment !== "cash" && input.payment !== "transfer") fields.push("payment");
	if (note !== null && note.length > 200) fields.push("note");
	if (fields.length > 0 || !read.ok) return { ok: false, reason: "invalid", fields };

	const squadId = input.saleId;
	const people = [
		{ id: crypto.randomUUID(), name: read.lead.name, phone: read.lead.phone, email: read.lead.email as string | null, mailingList: read.lead.mailingList },
		...read.members.map((m) => ({ id: crypto.randomUUID(), name: m.name, phone: m.phone, email: m.email, mailingList: false })),
	];
	const lead = people[0];

	const [squad] = await db.batch([
		db
			.prepare(
				`INSERT INTO squads (id, name, name_key, channel, created_at)
				 SELECT ?1, ?2, ?3, 'assisted', ?4
				   FROM settings s
				  WHERE s.id = 1
				    AND NOT EXISTS (SELECT 1 FROM squads WHERE id = ?1)
				    AND ${squadOpenSql("s", "?4")}
				    AND ${squadNameFreeSql("?3", "?4")}
				    AND ${placesTakenSql("?4")} + ${SQUAD_SIZE} <= s.capacity`,
			)
			.bind(squadId, read.squadName, read.nameKey, now),
		...people.flatMap((p) => [
			db
				.prepare(
					`INSERT INTO registrations
					   (id, status, channel, rep_id, guest_name, guest_phone, guest_email, has_plus_one, amount_due,
					    payment_method, payment_note, paid_at,
					    mailing_list, mailing_list_at, mailing_list_source, created_at, has_room,
					    promoter_id, discount_kobo, ticket_kobo, squad_id)
					 SELECT ?1, 'paid', 'assisted', ?2, ?3, ?4, ?5, 0, s.squad_price_kobo / ${SQUAD_SIZE},
					        ?6, ?7, ?8,
					        ?9, CASE WHEN ?9 = 1 THEN ?8 END, CASE WHEN ?9 = 1 THEN 'assisted' END, ?8, 0,
					        NULL, 0, s.squad_price_kobo / ${SQUAD_SIZE}, ?10
					   FROM settings s
					  WHERE s.id = 1
					    -- Only the batch that wrote the Squad: on a replay it already has its Lead.
					    AND EXISTS (SELECT 1 FROM squads WHERE id = ?10 AND lead_registration_id IS NULL)`,
				)
				.bind(p.id, input.repId, p.name, p.phone, p.email, input.payment, note, now, p.mailingList ? 1 : 0, squadId),
			// Logged only when the insert above wrote the member, so a replay is not logged.
			auditAfter(db, {
				by: input.repId,
				action: "sale.recorded",
				subject: "registration",
				subjectId: p.id,
				detail: { payment: input.payment, squad: squadId },
				now,
			}),
		]),
		db.prepare(`UPDATE squads SET lead_registration_id = ?2 WHERE id = ?1 AND lead_registration_id IS NULL`).bind(squadId, lead.id),
		...people.map((p) => guestTicketInsert(db, p.id, newTicketCode(), now)),
		// The first paid sale freezes the Ticket price, and the first paid Squad the Squad price, in this same transaction.
		...freezePriceAfterPaid(db, lead.id, input.repId, now),
		...freezeSquadPriceAfterPaid(db, lead.id, input.repId, now),
		// Last, so they see every Ticket this batch issued.
		...people.flatMap((p) => [queueTicketEmails(db, p.id, now), queueTicketWhatsapps(db, p.id, now), upgradeSweatPasses(db, p.id, now)]),
	]);

	if (squad.meta.changes === 1) return { ok: true, squadId };

	// Nothing was written. Either this form was already recorded, or the Squad was refused.
	const earlier = await db
		.prepare(
			`SELECT q.channel, q.name_key AS nameKey, l.rep_id AS repId, l.guest_phone AS leadPhone
			   FROM squads q LEFT JOIN registrations l ON l.id = q.lead_registration_id
			  WHERE q.id = ?1`,
		)
		.bind(squadId)
		.first<{ channel: string; nameKey: string; repId: number | null; leadPhone: string | null }>();
	if (earlier !== null) {
		// The same Squad sent twice. A form reused for another Squad (Back, then new details) is not that Squad.
		const same =
			earlier.channel === "assisted" &&
			earlier.repId === input.repId &&
			earlier.nameKey === read.nameKey &&
			earlier.leadPhone === read.lead.phone;
		return same ? { ok: true, squadId } : { ok: false, reason: "invalid", fields: ["saleId"] };
	}

	// Display only, after the refusal: says why, never decides whether to write.
	const settings = await getSettings(db);
	if (!squadsOpen(settings, now)) return { ok: false, reason: "squads-closed" };
	const free = await db.prepare(`SELECT ${squadNameFreeSql("?1", "?2")} AS free`).bind(read.nameKey, now).first<number>("free");
	if (free !== 1) return { ok: false, reason: "name-taken" };
	return { ok: false, reason: "sold-out", placesLeft: await placesLeft(db, now) };
}

/** One of a Squad's five, with their own Guest Ticket. */
export interface SquadMember {
	registrationId: string;
	/** The Squad Lead, who is member 1. */
	lead: boolean;
	name: string;
	phone: string;
	email: string | null;
	status: "held" | "paid" | "expired" | "needs_refund" | "cancelled";
	ticketCode: string | null;
}

/** A Squad as the Rep who sold it (or an Admin) sees it. */
export interface SquadSale {
	squadId: string;
	name: string;
	channel: "online" | "assisted";
	repId: number | null;
	payment: PaymentMethod | null;
	note: string | null;
	paidAt: number | null;
	/** The Squad price: all five Tickets, before any Paystack fee and without a room added to a member later. */
	amountKobo: number;
	/** In form order, the Lead first. */
	members: SquadMember[];
}

interface SquadSaleRow extends Omit<SquadMember, "lead"> {
	lead: number;
	squadId: string;
	squadName: string;
	channel: SquadSale["channel"];
	repId: number | null;
	payment: PaymentMethod | null;
	note: string | null;
	paidAt: number | null;
	amountKobo: number;
}

/**
 * A Squad and its five members, or null when it does not exist or `staff`
 * may not see it: a Rep sees only Squads they sold, an Admin sees all.
 */
export async function squadSaleFor(db: D1Database, squadId: string, staff: StaffMember): Promise<SquadSale | null> {
	const { results } = await db
		.prepare(
			`SELECT q.id AS squadId, q.name AS squadName, q.channel, l.rep_id AS repId,
			        l.payment_method AS payment, l.payment_note AS note, l.paid_at AS paidAt, r.ticket_kobo AS amountKobo,
			        r.id AS registrationId, r.id = l.id AS lead, r.guest_name AS name, r.guest_phone AS phone,
			        r.guest_email AS email, r.status, t.code AS ticketCode
			   FROM squads q
			   JOIN registrations l ON l.id = q.lead_registration_id
			   JOIN registrations r ON r.squad_id = q.id
			   LEFT JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest'
			  WHERE q.id = ?1 AND (?2 = 'admin' OR l.rep_id = ?3)
			  ORDER BY r.rowid`,
		)
		.bind(squadId, staff.role, staff.id)
		.all<SquadSaleRow>();
	const first = results[0];
	if (first === undefined) return null;
	return {
		squadId: first.squadId,
		name: first.squadName,
		channel: first.channel,
		repId: first.repId,
		payment: first.payment,
		note: first.note,
		paidAt: first.paidAt,
		amountKobo: results.reduce((sum, row) => sum + row.amountKobo, 0),
		members: results.map((row) => ({
			registrationId: row.registrationId,
			lead: row.lead === 1,
			name: row.name,
			phone: row.phone,
			email: row.email,
			status: row.status,
			ticketCode: row.ticketCode,
		})),
	};
}
