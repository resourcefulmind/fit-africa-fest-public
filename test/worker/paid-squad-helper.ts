import { env } from "cloudflare:workers";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createSquadHold } from "../../src/lib/squads/hold";
import type { SquadInput } from "../../src/lib/squads/squad";
import { fakePaystack } from "./fake-paystack";

/** One member of a paid Squad: their Registration and Guest Ticket, the Lead first. */
export interface PaidMember {
	registrationId: string;
	name: string;
	code: string;
}

/**
 * A Squad paid the way a Squad Lead pays online (docs/specs/squads.md,
 * Design > Paying): `createSquadHold`, `startPayment` on the Lead against a
 * fake Paystack, the Squad price plus one fee charged, then `confirmPayment`,
 * which makes all five paid, issues a Guest Ticket each and queues their
 * messages. Switches Squads on first.
 */
export async function paidSquad(input: SquadInput, now: number): Promise<{ squadId: string; members: PaidMember[] }> {
	await env.DB.prepare("UPDATE settings SET squads_on = 1 WHERE id = 1").run();
	const hold = await createSquadHold(env.DB, input, now);
	if (!hold.ok) throw new Error(`setup: Squad refused: ${JSON.stringify(hold)}`);
	const paystack = fakePaystack();
	const started = await startPayment(env.DB, paystack.config, hold.registrationId, "https://fitafricafest.com", now);
	if (!started.ok) throw new Error(`setup: payment not started: ${JSON.stringify(started)}`);
	paystack.transactions.set(started.reference, { status: "success", amount: withPaystackFee(hold.amountKobo), currency: "NGN", reference: started.reference });
	const confirmed = await confirmPayment(env.DB, paystack.config, started.reference, now);
	if (confirmed.outcome !== "paid") throw new Error(`setup: Squad not paid: ${JSON.stringify(confirmed)}`);
	const { results } = await env.DB.prepare(
		`SELECT r.id AS registrationId, t.name, t.code
		   FROM registrations r JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest'
		  WHERE r.squad_id = ?1 ORDER BY r.rowid`,
	)
		.bind(hold.squadId)
		.all<PaidMember>();
	return { squadId: hold.squadId, members: results };
}
