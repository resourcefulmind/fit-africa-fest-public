import { env } from "cloudflare:workers";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { createSquadHold } from "../../src/lib/squads/hold";
import { fakePaystack, type FakePaystack } from "./fake-paystack";

/** ₦200,000 for five, plus one Paystack fee of ₦2,150. */
export const SQUAD_CHARGED = 20_215_000;
/** One fifth of the ₦200,000 Squad price. */
export const SQUAD_SHARE = 4_000_000;

export interface PaidSquad {
	paystack: FakePaystack;
	squadId: string;
	/** The Squad's one Paystack payment, on the Squad Lead's Registration. */
	reference: string;
	/** The five Registrations in form order, the Squad Lead first. */
	members: { id: string; name: string }[];
}

let n = 0;

/**
 * A Squad held at `now` through the real path (Squads switched on,
 * `createSquadHold`, `startPayment` on the Lead), with Paystack holding a
 * successful payment that nobody has confirmed yet.
 */
export async function squadWithPayment(now: number, input: { name?: string } = {}): Promise<PaidSquad> {
	await env.DB.prepare(
		`UPDATE settings SET squad_price_kobo = 20000000, squads_on = 1, sales_open_at = ?1, squads_end_at = ?2 WHERE id = 1`,
	)
		.bind(now - 86_400_000, now + 86_400_000)
		.run();
	const tag = String(++n).padStart(2, "0");
	const paystack = fakePaystack();
	const hold = await createSquadHold(
		env.DB,
		{
			squadName: input.name ?? `Yaba Runners ${tag}`,
			lead: { name: "Ada Lead", phone: `0803 600 ${tag}01`, email: `ada.lead.${tag}@example.test`, mailingList: false },
			members: [
				{ name: "Bisi Two", phone: `0803 600 ${tag}02`, email: `bisi.${tag}@example.test` },
				{ name: "Chidi Three", phone: `0803 600 ${tag}03`, email: "" },
				{ name: "Dayo Four", phone: `0803 600 ${tag}04`, email: "" },
				{ name: "Efe Five", phone: `0803 600 ${tag}05`, email: "" },
			],
		},
		now,
	);
	if (!hold.ok) throw new Error(`setup: ${hold.reason}`);
	const started = await startPayment(env.DB, paystack.config, hold.registrationId, "https://fitafricafest.com", now);
	if (!started.ok) throw new Error("setup: startPayment");
	// Paystack's customer is the email `startPayment` sent: the Squad Lead's.
	const paid = { status: "success", amount: SQUAD_CHARGED, currency: "NGN", reference: started.reference, customer: { email: hold.email } };
	paystack.transactions.set(started.reference, paid);
	const { results: members } = await env.DB.prepare("SELECT id, guest_name AS name FROM registrations WHERE squad_id = ?1 ORDER BY rowid")
		.bind(hold.squadId)
		.all<{ id: string; name: string }>();
	return { paystack, squadId: hold.squadId, reference: started.reference, members };
}

/** A Squad paid on time: five paid Registrations with a Ticket each. */
export async function paidSquadOnline(now: number, input: { name?: string } = {}): Promise<PaidSquad> {
	const squad = await squadWithPayment(now, input);
	const confirmed = await confirmPayment(env.DB, squad.paystack.config, squad.reference, now);
	if (confirmed.outcome !== "paid") throw new Error(`setup: ${confirmed.outcome}`);
	return squad;
}
