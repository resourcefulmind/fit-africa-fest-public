import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold, HOLD_MS } from "../../src/lib/online/hold";
import { POLL_VERIFY_MS, registrationStatus } from "../../src/lib/online/status";
import { createSquadHold } from "../../src/lib/squads/hold";
import { fakePaystack, type FakePaystack } from "./fake-paystack";

const CHARGED = withPaystackFee(6_000_000);

const NOW = Date.parse("2026-11-03T14:00:00+01:00");

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM squads"),
	]);
});

async function started(paystack: FakePaystack, plusOne = false) {
	const hold = await createHold(
		env.DB,
		{
			name: "Poll Guest",
			phone: "0803 000 0700",
			email: "poll-guest@example.test",
			mailingList: false,
			plusOne: plusOne ? { name: "Poll Plus", phone: "0803 000 0701", email: "" } : null,
		},
		NOW,
	);
	if (!hold.ok) throw new Error("setup");
	const attempt = await startPayment(env.DB, paystack.config, hold.registrationId, "https://fitafricafest.com", NOW);
	if (!attempt.ok) throw new Error("setup");
	return attempt.reference;
}

const paid = (paystack: FakePaystack, reference: string) =>
	paystack.transactions.set(reference, { status: "success", amount: CHARGED, currency: "NGN", reference });

const verifyCalls = (paystack: FakePaystack) => paystack.calls.filter((c) => c.url.includes("/transaction/verify/")).length;

describe("registrationStatus", () => {
	it("shows the Guest's Ticket, then the Plus-One's, once the Registration is paid", async () => {
		const paystack = fakePaystack();
		const reference = await started(paystack, true);
		paid(paystack, reference);
		await confirmPayment(env.DB, paystack.config, reference, NOW);

		const status = await registrationStatus(env.DB, paystack.config, reference, NOW + 1000);

		expect(status).toMatchObject({
			state: "paid",
			tickets: [
				{ kind: "guest", name: "Poll Guest", code: expect.stringMatching(/^[A-Z2-7]{26}$/), phone: "2348030000700" },
				{ kind: "plus_one", name: "Poll Plus", code: expect.stringMatching(/^[A-Z2-7]{26}$/), phone: "2348030000701" },
			],
		});
	});

	it("asks Paystack itself when the webhook has not arrived, and issues the Tickets from that answer", async () => {
		const paystack = fakePaystack();
		const reference = await started(paystack);
		paid(paystack, reference);

		const status = await registrationStatus(env.DB, paystack.config, reference, NOW + 5000);

		expect(status.state).toBe("paid");
		expect(status.tickets).toHaveLength(1);
		expect(verifyCalls(paystack)).toBe(1);
	});

	it("waits while Paystack has no payment yet, asking it at most once every few seconds however often the page polls", async () => {
		const paystack = fakePaystack();
		const reference = await started(paystack);
		paystack.transactions.set(reference, { status: "ongoing", amount: CHARGED, currency: "NGN", reference });

		for (const t of [0, 1000, 2000, POLL_VERIFY_MS - 1]) {
			expect(await registrationStatus(env.DB, paystack.config, reference, NOW + 1000 + t)).toEqual({ state: "waiting", tickets: [], room: false });
		}
		expect(verifyCalls(paystack)).toBe(1);
		await registrationStatus(env.DB, paystack.config, reference, NOW + 1000 + POLL_VERIFY_MS);
		expect(verifyCalls(paystack)).toBe(2);
	});

	it("says the Hold ended when 30 minutes pass without a payment", async () => {
		const paystack = fakePaystack();
		const reference = await started(paystack);

		expect(await registrationStatus(env.DB, paystack.config, reference, NOW + HOLD_MS)).toEqual({ state: "ended", tickets: [], room: false });
	});

	it("says a Plus-One was named while there are no Tickets yet, so the page can say places and tickets", async () => {
		const paystack = fakePaystack();
		const reference = await started(paystack, true);

		expect(await registrationStatus(env.DB, paystack.config, reference, NOW + HOLD_MS)).toEqual({
			state: "ended",
			tickets: [],
			room: false,
			plusOne: true,
		});
	});

	it("still waits on the database alone while Paystack is down or not configured", async () => {
		const paystack = fakePaystack();
		const reference = await started(paystack);
		paystack.failWith = new Response("down", { status: 502 });

		expect(await registrationStatus(env.DB, paystack.config, reference, NOW + 1000)).toEqual({ state: "waiting", tickets: [], room: false });
		expect(await registrationStatus(env.DB, null, reference, NOW + 1000 + POLL_VERIFY_MS)).toEqual({ state: "waiting", tickets: [], room: false });
	});

	it("answers unknown for a reference we never issued or that is malformed, without asking Paystack", async () => {
		const paystack = fakePaystack();

		expect(await registrationStatus(env.DB, paystack.config, "ffa-nope-1", NOW)).toEqual({ state: "unknown", tickets: [], room: false });
		expect(await registrationStatus(env.DB, paystack.config, "x".repeat(300), NOW)).toEqual({ state: "unknown", tickets: [], room: false });
		expect(paystack.calls).toHaveLength(0);
	});
});

describe("registrationStatus for a Squad", () => {
	beforeEach(async () => {
		await env.DB.prepare(
			`UPDATE settings SET squad_price_kobo = 20000000, squads_on = 1, sales_open_at = ?1, squads_end_at = ?2 WHERE id = 1`,
		)
			.bind(NOW - 86_400_000, NOW + 86_400_000)
			.run();
	});

	async function squadStarted(paystack: FakePaystack) {
		const hold = await createSquadHold(
			env.DB,
			{
				squadName: "Surulere Squad",
				lead: { name: "Ada Lead", phone: "0803 000 0711", email: "ada@example.test", mailingList: false },
				members: [
					{ name: "Bisi Two", phone: "0803 000 0712", email: "" },
					{ name: "Chidi Three", phone: "0803 000 0713", email: "" },
					{ name: "Dayo Four", phone: "0803 000 0714", email: "" },
					{ name: "Efe Five", phone: "0803 000 0715", email: "" },
				],
			},
			NOW,
		);
		if (!hold.ok) throw new Error("setup");
		const attempt = await startPayment(env.DB, paystack.config, hold.registrationId, "https://fitafricafest.com", NOW);
		if (!attempt.ok) throw new Error("setup");
		return attempt.reference;
	}

	it("shows the Squad's name and all five Tickets once paid, the Squad Lead's first, then in form order", async () => {
		const paystack = fakePaystack();
		const reference = await squadStarted(paystack);
		paystack.transactions.set(reference, { status: "success", amount: 20_215_000, currency: "NGN", reference });
		await confirmPayment(env.DB, paystack.config, reference, NOW);

		const status = await registrationStatus(env.DB, paystack.config, reference, NOW + 1000);

		expect(status).toMatchObject({ state: "paid", squad: { name: "Surulere Squad" } });
		expect(status.tickets.map((t) => [t.kind, t.name, t.phone, t.squadLead])).toEqual([
			["guest", "Ada Lead", "2348030000711", true],
			["guest", "Bisi Two", "2348030000712", undefined],
			["guest", "Chidi Three", "2348030000713", undefined],
			["guest", "Dayo Four", "2348030000714", undefined],
			["guest", "Efe Five", "2348030000715", undefined],
		]);
	});

	it("names the Squad while the payment is still being confirmed", async () => {
		const paystack = fakePaystack();
		const reference = await squadStarted(paystack);

		expect(await registrationStatus(env.DB, paystack.config, reference, NOW + 1000)).toEqual({
			state: "waiting",
			tickets: [],
			room: false,
			squad: { name: "Surulere Squad" },
		});
	});
});
