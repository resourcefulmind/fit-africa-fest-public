import { createSquadHold } from "../../src/lib/squads/hold";
import type { SquadInput } from "../../src/lib/squads/squad";
import { newTicketCode } from "../../src/lib/sales/ticket-code";

let n = 0;

/** A Squad form with its own phones; `squadName` as given. */
export function squadForm(squadName: string, leadName = "Ada Lead"): SquadInput {
	const phone = () => `0803 500 ${String(++n).padStart(4, "0")}`;
	return {
		squadName,
		lead: { name: leadName, phone: phone(), email: `lead-${n}@example.test`, mailingList: false },
		members: ["Bisi Two", "Chidi Three", "Dayo Four", "Efe Five"].map((name) => ({ name, phone: phone(), email: "" })),
	};
}

/**
 * Starts a Squad with `createSquadHold` at `now`, switching Squads on for it.
 * Its five Registrations stay held.
 */
export async function heldSquad(db: D1Database, form: SquadInput, now: number): Promise<{ squadId: string; leadId: string; memberIds: string[] }> {
	await db
		.prepare(
			`UPDATE settings SET squads_on = 1, sales_open_at = MIN(sales_open_at, ?1), squads_end_at = MAX(squads_end_at, ?1 + 1)
			  WHERE id = 1`,
		)
		.bind(now)
		.run();
	const hold = await createSquadHold(db, form, now);
	if (!hold.ok) throw new Error(`Squad refused: ${hold.reason}`);
	const { results } = await db
		.prepare("SELECT id FROM registrations WHERE squad_id = ?1 ORDER BY rowid")
		.bind(hold.squadId)
		.all<{ id: string }>();
	return { squadId: hold.squadId, leadId: hold.registrationId, memberIds: results.map((r) => r.id) };
}

/**
 * Pays a held Squad at `paidAt` as `confirmPayment` will: all five
 * Registrations paid in one go, and one Guest Ticket each.
 */
export async function paySquad(db: D1Database, squadId: string, paidAt: number): Promise<void> {
	const { results } = await db
		.prepare("SELECT id FROM registrations WHERE squad_id = ?1 AND status IN ('held', 'expired')")
		.bind(squadId)
		.all<{ id: string }>();
	await db.batch([
		db.prepare("UPDATE registrations SET status = 'paid', paid_at = ?2 WHERE squad_id = ?1 AND status IN ('held', 'expired')").bind(squadId, paidAt),
		...results.map((r) =>
			db
				.prepare(
					`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
					 SELECT ?1, id, 'guest', guest_name, guest_phone, guest_email, ?2, ?3 FROM registrations WHERE id = ?4`,
				)
				.bind(crypto.randomUUID(), newTicketCode(), paidAt, r.id),
		),
	]);
}

/** A Squad started and paid at `now`. */
export async function paidSquad(db: D1Database, form: SquadInput, now: number): Promise<{ squadId: string; leadId: string; memberIds: string[] }> {
	const squad = await heldSquad(db, form, now);
	await paySquad(db, squad.squadId, now);
	return squad;
}
