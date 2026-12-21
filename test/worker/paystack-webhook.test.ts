import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { startPayment } from "../../src/lib/online/checkout";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold } from "../../src/lib/online/hold";
import { handlePaystackWebhook } from "../../src/lib/online/webhook";
import { fakePaystack, sign, type FakePaystack } from "./fake-paystack";

const CHARGED = withPaystackFee(6_000_000);

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const URL_ = "https://fitafricafest.com/api/paystack/webhook";

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
	]);
});

async function held(paystack: FakePaystack) {
	const hold = await createHold(
		env.DB,
		{ name: "Hook Guest", phone: "0803 000 0600", email: "hook-guest@example.test", mailingList: false, plusOne: null },
		NOW,
	);
	if (!hold.ok) throw new Error("setup");
	const started = await startPayment(env.DB, paystack.config, hold.registrationId, "https://fitafricafest.com", NOW);
	if (!started.ok) throw new Error("setup");
	paystack.transactions.set(started.reference, { status: "success", amount: CHARGED, currency: "NGN", reference: started.reference });
	return { registrationId: hold.registrationId, reference: started.reference };
}

const chargeSuccess = (reference: string, amount = 6000000) =>
	JSON.stringify({ event: "charge.success", data: { reference, amount, currency: "NGN", status: "success" } });

const post = (body: string, signature: string | null) =>
	new Request(URL_, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...(signature === null ? {} : { "x-paystack-signature": signature }) },
		body,
	});

const status = (id: string) => env.DB.prepare("SELECT status FROM registrations WHERE id = ?1").bind(id).first("status");
const tickets = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets").first<number>("n")) ?? 0;

describe("POST /api/paystack/webhook", () => {
	it("marks the Registration paid once the signature checks out and Paystack's verify API agrees", async () => {
		const paystack = fakePaystack();
		const { registrationId, reference } = await held(paystack);
		const body = chargeSuccess(reference);

		const response = await handlePaystackWebhook(post(body, await sign(body)), { db: env.DB, paystack: paystack.config, now: NOW });

		expect(response.status).toBe(200);
		expect(await status(registrationId)).toBe("paid");
		expect(await tickets()).toBe(1);
		expect(paystack.calls.at(-1)?.url).toContain(`/transaction/verify/${reference}`);
	});

	it("rejects a missing, wrong or tampered signature with 401 before reading the event or asking Paystack", async () => {
		const paystack = fakePaystack();
		const { registrationId, reference } = await held(paystack);
		const callsBefore = paystack.calls.length;
		const body = chargeSuccess(reference);
		const tampered = chargeSuccess(reference, 100);

		for (const request of [
			post(body, null),
			post(body, "00".repeat(64)),
			post(body, await sign(body, "sk_test_someone_elses_key")),
			post(tampered, await sign(body)),
			post("not json at all", "abc"),
		]) {
			const response = await handlePaystackWebhook(request, { db: env.DB, paystack: paystack.config, now: NOW });
			expect(response.status).toBe(401);
		}
		expect(paystack.calls).toHaveLength(callsBefore);
		expect(await status(registrationId)).toBe("held");
		expect(await tickets()).toBe(0);
	});

	it("does not trust the event's own amount: the verify API's answer decides", async () => {
		const paystack = fakePaystack();
		const { registrationId, reference } = await held(paystack);
		paystack.transactions.set(reference, { status: "success", amount: 100, currency: "NGN", reference });
		// A correctly signed event claiming the full amount, which Paystack's verify contradicts.
		const body = chargeSuccess(reference);

		const response = await handlePaystackWebhook(post(body, await sign(body)), { db: env.DB, paystack: paystack.config, now: NOW });

		expect(response.status).toBe(200);
		expect(await status(registrationId)).toBe("held");
		expect(await tickets()).toBe(0);
	});

	it("answers a replayed delivery with 200 and changes nothing", async () => {
		const paystack = fakePaystack();
		const { reference } = await held(paystack);
		const body = chargeSuccess(reference);
		const deps = { db: env.DB, paystack: paystack.config, now: NOW };
		await handlePaystackWebhook(post(body, await sign(body)), deps);
		const audit = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log").first("n");

		const again = await handlePaystackWebhook(post(body, await sign(body)), { ...deps, now: NOW + 3 * 60_000 });

		expect(again.status).toBe(200);
		expect(await tickets()).toBe(1);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM payments").first("n")).toBe(1);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox").first("n")).toBe(2); // one email, one WhatsApp
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log").first("n")).toBe(audit);
	});

	it("returns a retryable 503 when Paystack's verify API is down, so Paystack delivers again later", async () => {
		const paystack = fakePaystack();
		const { registrationId, reference } = await held(paystack);
		paystack.failWith = new Response("down", { status: 503 });
		const body = chargeSuccess(reference);

		const response = await handlePaystackWebhook(post(body, await sign(body)), { db: env.DB, paystack: paystack.config, now: NOW });

		expect(response.status).toBe(503);
		expect(await status(registrationId)).toBe("held");
	});

	it("acknowledges events it does not act on, and references that are not ours, without writing", async () => {
		const paystack = fakePaystack();
		const deps = { db: env.DB, paystack: paystack.config, now: NOW };
		const refund = JSON.stringify({ event: "refund.processed", data: { reference: "x" } });
		const foreign = chargeSuccess("someone-elses-reference");

		expect((await handlePaystackWebhook(post(refund, await sign(refund)), deps)).status).toBe(200);
		expect((await handlePaystackWebhook(post(foreign, await sign(foreign)), deps)).status).toBe(200);
		expect(paystack.calls).toHaveLength(0);
	});

	it("refuses signed bodies that are not a usable event with 400", async () => {
		const paystack = fakePaystack();
		const deps = { db: env.DB, paystack: paystack.config, now: NOW };
		for (const body of ["{not json", JSON.stringify({ event: "charge.success", data: {} })]) {
			expect((await handlePaystackWebhook(post(body, await sign(body)), deps)).status).toBe(400);
		}
	});

	it("is unavailable (503) while PAYSTACK_SECRET_KEY is unset, since no signature can be checked", async () => {
		const body = chargeSuccess("ffa-any-1");
		const response = await handlePaystackWebhook(post(body, await sign(body)), { db: env.DB, paystack: null, now: NOW });
		expect(response.status).toBe(503);
	});
});
