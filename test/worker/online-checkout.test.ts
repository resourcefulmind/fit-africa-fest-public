import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { checkoutAvailability, startPayment } from "../../src/lib/online/checkout";
import { createHold, HOLD_MS } from "../../src/lib/online/hold";
import { placesLeft } from "../../src/lib/sales/places";
import { createSquadHold } from "../../src/lib/squads/hold";
import { fakePaystack, TEST_SECRET } from "./fake-paystack";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const ORIGIN = "https://fitafricafest.com";

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("UPDATE settings SET capacity = 200 WHERE id = 1"),
	]);
});

async function hold(plusOne = false) {
	const result = await createHold(
		env.DB,
		{
			name: "Checkout Guest",
			phone: "0803 000 0300",
			email: "checkout-guest@example.test",
			mailingList: false,
			plusOne: plusOne ? { name: "Checkout Plus", phone: "0803 000 0301", email: "" } : null,
		},
		NOW,
	);
	if (!result.ok) throw new Error("setup");
	return result.registrationId;
}

describe("startPayment", () => {
	it("initialises a Paystack transaction in kobo and NGN, Paystack's fee added, with its own reference and the Registration in metadata", async () => {
		const paystack = fakePaystack();
		const id = await hold(true);

		const result = await startPayment(env.DB, paystack.config, id, ORIGIN, NOW + 1000);

		expect(result).toEqual({ ok: true, reference: `ffa-${id}-1`, authorizationUrl: `https://checkout.paystack.com/ffa-${id}-1` });
		expect(paystack.calls).toHaveLength(1);
		const [call] = paystack.calls;
		expect(call.method).toBe("POST");
		expect(call.url).toBe("https://api.paystack.co/transaction/initialize");
		expect(call.auth).toBe(`Bearer ${TEST_SECRET}`);
		expect(call.body).toEqual({
			email: "checkout-guest@example.test",
			// ₦60,000 plus ₦1,093: Paystack's 1.5% and ₦100, with VAT, of ₦61,093 leaves the committee ₦60,000.
			amount: 6109300,
			currency: "NGN",
			reference: `ffa-${id}-1`,
			callback_url: `${ORIGIN}/register/done`,
			metadata: {
				registration_id: id,
				cancel_action: `${ORIGIN}/register?cancelled=1`,
				custom_fields: [{ display_name: "Booking reference", variable_name: "registration_id", value: id }],
			},
		});
		// Channels stay unset so the dashboard decides (OPay is not a channel value).
		expect(call.body).not.toHaveProperty("channels");
		expect(
			await env.DB.prepare("SELECT reference, registration_id, attempt, amount_kobo, fee_kobo, authorization_url FROM payment_attempts").first(),
		).toEqual({
			reference: `ffa-${id}-1`,
			registration_id: id,
			attempt: 1,
			amount_kobo: 6109300,
			fee_kobo: 109300,
			authorization_url: `https://checkout.paystack.com/ffa-${id}-1`,
		});
	});

	it("gives every new attempt on the same Hold a new reference, never the bare Registration id", async () => {
		const paystack = fakePaystack();
		const id = await hold();

		await startPayment(env.DB, paystack.config, id, ORIGIN, NOW);
		const second = await startPayment(env.DB, paystack.config, id, ORIGIN, NOW + 5000);

		expect(second).toMatchObject({ ok: true, reference: `ffa-${id}-2` });
		expect(paystack.calls.map((c) => (c.body as { reference: string }).reference)).toEqual([`ffa-${id}-1`, `ffa-${id}-2`]);
	});

	it("does not call Paystack for a Hold that has ended or a Registration that is not held", async () => {
		const paystack = fakePaystack();
		const id = await hold();

		expect(await startPayment(env.DB, paystack.config, id, ORIGIN, NOW + HOLD_MS)).toEqual({ ok: false, reason: "not-held" });
		expect(await startPayment(env.DB, paystack.config, crypto.randomUUID(), ORIGIN, NOW)).toEqual({ ok: false, reason: "not-held" });
		expect(paystack.calls).toHaveLength(0);
	});

	it("releases the Hold's Places when Paystack refuses or cannot be reached, so they are not stuck for 30 minutes", async () => {
		for (const failure of [
			Response.json({ status: false, message: "Invalid key" }, { status: 401 }),
			new Response("upstream down", { status: 502 }),
			"network" as const,
		]) {
			const paystack = fakePaystack();
			paystack.failWith = failure;
			const id = await hold(true);
			expect(await placesLeft(env.DB, NOW)).toBe(198);

			expect(await startPayment(env.DB, paystack.config, id, ORIGIN, NOW)).toEqual({ ok: false, reason: "unavailable" });
			expect(await placesLeft(env.DB, NOW)).toBe(200);
			expect(await env.DB.prepare("SELECT status FROM registrations WHERE id = ?1").bind(id).first("status")).toBe("expired");
		}
	});
});

describe("checkoutAvailability", () => {
	const OPEN = Date.parse("2026-11-01T00:00:00+01:00");
	const ready = { paystack: true, botCheck: true };

	it("is open from the sales opening time in settings while Places are left and the keys are set", async () => {
		expect(await checkoutAvailability(env.DB, ready, OPEN)).toEqual({ open: true });
		expect(await checkoutAvailability(env.DB, ready, OPEN - 1)).toEqual({ open: false, reason: "not-open-yet", opensAt: OPEN });
	});

	it("is off while PAYSTACK_SECRET_KEY or the Turnstile keys are unset", async () => {
		expect(await checkoutAvailability(env.DB, { paystack: false, botCheck: true }, NOW)).toEqual({ open: false, reason: "not-configured" });
		expect(await checkoutAvailability(env.DB, { paystack: true, botCheck: false }, NOW)).toEqual({ open: false, reason: "not-configured" });
	});

	it("names the opening time before sales open, even while the keys are unset", async () => {
		const unset = { paystack: false, botCheck: true };
		expect(await checkoutAvailability(env.DB, unset, OPEN - 1)).toEqual({ open: false, reason: "not-open-yet", opensAt: OPEN });
	});

	it("is off when Sold Out, and opens again when a Hold ends", async () => {
		await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();
		await hold();

		expect(await checkoutAvailability(env.DB, ready, NOW)).toEqual({ open: false, reason: "sold-out" });
		expect(await checkoutAvailability(env.DB, ready, NOW + HOLD_MS)).toEqual({ open: true });
	});
});

describe("startPayment for a Squad", () => {
	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM squads"),
			env.DB.prepare(
				`UPDATE settings SET price_kobo = 5000000, squad_price_kobo = 20000000, squads_on = 1, sales_open_at = ?1,
				        squads_end_at = ?2 WHERE id = 1`,
			).bind(NOW - 86_400_000, NOW + 86_400_000),
		]);
	});

	async function squadHold() {
		const result = await createSquadHold(
			env.DB,
			{
				squadName: "Checkout Squad",
				lead: { name: "Squad Lead", phone: "0803 000 0310", email: "lead@example.test", mailingList: false },
				members: [2, 3, 4, 5].map((i) => ({ name: `Member ${i}`, phone: `0803 000 031${i}`, email: "" })),
			},
			NOW,
		);
		if (!result.ok) throw new Error("setup");
		return result;
	}

	it("asks Paystack for the whole Squad price plus one fee, ₦202,150, on the Squad Lead's Registration", async () => {
		const paystack = fakePaystack();
		const { registrationId: id } = await squadHold();

		const result = await startPayment(env.DB, paystack.config, id, ORIGIN, NOW + 1000);

		expect(result).toMatchObject({ ok: true, reference: `ffa-${id}-1` });
		expect(paystack.calls[0].body).toMatchObject({
			email: "lead@example.test",
			amount: 20_215_000,
			callback_url: `${ORIGIN}/register/done`,
			metadata: { registration_id: id, cancel_action: `${ORIGIN}/squad?cancelled=1&ref=ffa-${id}-1` },
		});
		expect(await env.DB.prepare("SELECT registration_id, amount_kobo, fee_kobo FROM payment_attempts").all()).toMatchObject({
			results: [{ registration_id: id, amount_kobo: 20_215_000, fee_kobo: 215_000 }],
		});
	});

	it("releases all five Places when Paystack gives no Checkout", async () => {
		const paystack = fakePaystack();
		paystack.failWith = "network";
		const { registrationId: id } = await squadHold();

		expect(await startPayment(env.DB, paystack.config, id, ORIGIN, NOW)).toEqual({ ok: false, reason: "unavailable" });
		expect(await env.DB.prepare("SELECT status, COUNT(*) AS n FROM registrations GROUP BY status").all()).toMatchObject({
			results: [{ status: "expired", n: 5 }],
		});
		expect(await placesLeft(env.DB, NOW)).toBe(200);
	});

	it("starts no payment on a member who is not the Squad Lead", async () => {
		const paystack = fakePaystack();
		const { squadId } = await squadHold();
		const member = await env.DB.prepare(
			"SELECT id FROM registrations WHERE squad_id = ?1 AND id <> (SELECT lead_registration_id FROM squads WHERE id = ?1) LIMIT 1",
		)
			.bind(squadId)
			.first<string>("id");

		expect(await startPayment(env.DB, paystack.config, member!, ORIGIN, NOW)).toEqual({ ok: false, reason: "not-held" });
		expect(paystack.calls).toHaveLength(0);
	});
});
