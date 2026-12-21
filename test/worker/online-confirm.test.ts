import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold, expireHolds, HOLD_MS } from "../../src/lib/online/hold";
import { placesLeft } from "../../src/lib/sales/places";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { getSettings } from "../../src/lib/settings";
import { createSquadHold } from "../../src/lib/squads/hold";
import { createSweatPass } from "../../src/lib/sweat/passes";
import { refundsDue } from "../../src/lib/online/refunds";
import { fakePaystack, type FakePaystack } from "./fake-paystack";
import { makePromoter, promoterAdmin } from "./promoter-helpers";
import { updatePromoter } from "../../src/lib/promoters/promoters";
import { listPromoters } from "../../src/lib/promoters/report";

/** What Paystack charges for the ₦60,000 ticket, its fee included. */
const CHARGED = withPaystackFee(6_000_000);

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const ORIGIN = "https://fitafricafest.com";

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		// A pass upgraded by a Registration points at it.
		env.DB.prepare("DELETE FROM sweat_passes"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM promoters"),
		env.DB.prepare("UPDATE settings SET capacity = 200, price_frozen = 0 WHERE id = 1"),
	]);
});

const plusOne = { name: "Paid Plus", phone: "0803 000 0401", email: "paid-plus@example.test" };

/** A live Hold with one Paystack attempt started, and the fake Paystack that knows it. */
async function heldWithAttempt(options: { plusOne?: boolean; phone?: string; code?: string; at?: number } = {}) {
	const paystack = fakePaystack();
	const hold = await createHold(
		env.DB,
		{
			name: "Paid Guest",
			phone: options.phone ?? "0803 000 0400",
			email: "paid-guest@example.test",
			mailingList: false,
			plusOne: options.plusOne ? plusOne : null,
			code: options.code,
		},
		options.at ?? NOW,
	);
	if (!hold.ok) throw new Error(`setup: ${hold.reason}`);
	const started = await startPayment(env.DB, paystack.config, hold.registrationId, ORIGIN, options.at ?? NOW);
	if (!started.ok) throw new Error("setup");
	return { paystack, registrationId: hold.registrationId, reference: started.reference };
}

function paidAtPaystack(paystack: FakePaystack, reference: string, overrides = {}) {
	paystack.transactions.set(reference, { status: "success", amount: CHARGED, currency: "NGN", reference, ...overrides });
}

const counts = async () => {
	const [t, o, p, a] = await env.DB.batch<{ n: number }>([
		env.DB.prepare("SELECT COUNT(*) AS n FROM tickets"),
		env.DB.prepare("SELECT COUNT(*) AS n FROM outbox"),
		env.DB.prepare("SELECT COUNT(*) AS n FROM payments"),
		env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log"),
	]);
	return { tickets: t.results[0].n, outbox: o.results[0].n, payments: p.results[0].n, audit: a.results[0].n };
};

const status = (id: string) => env.DB.prepare("SELECT status FROM registrations WHERE id = ?1").bind(id).first("status");

describe("confirmPayment", () => {
	it("issues the Guest's and the Plus-One's Tickets once Paystack verifies the exact payment, and queues their emails", async () => {
		const { paystack, registrationId, reference } = await heldWithAttempt({ plusOne: true });
		paidAtPaystack(paystack, reference, { channel: "bank_transfer", id: 4099260516, fees: 107500 });

		const result = await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000);

		expect(result).toEqual({ outcome: "paid", registrationId });
		expect(paystack.calls.at(-1)?.url).toBe(`https://api.paystack.co/transaction/verify/${reference}`);
		expect(await env.DB.prepare("SELECT status, paid_at, paystack_reference FROM registrations").first()).toEqual({
			status: "paid",
			paid_at: NOW + 60_000,
			paystack_reference: reference,
		});
		expect(
			await env.DB.prepare("SELECT reference, registration_id, amount_kobo, currency, channel, paystack_id, fees_kobo FROM payments").first(),
		).toEqual({
			reference,
			registration_id: registrationId,
			amount_kobo: CHARGED,
			currency: "NGN",
			channel: "bank_transfer",
			paystack_id: "4099260516",
			fees_kobo: 107500,
		});

		const tickets = await env.DB.prepare("SELECT kind, name, phone, email, code FROM tickets ORDER BY kind").all<{
			kind: string;
			code: string;
		}>();
		expect(tickets.results).toMatchObject([
			{ kind: "guest", name: "Paid Guest", phone: "2348030000400", email: "paid-guest@example.test" },
			{ kind: "plus_one", name: "Paid Plus", phone: "2348030000401", email: "paid-plus@example.test" },
		]);
		const [guest, plus] = tickets.results;
		expect(guest.code).toMatch(/^[A-Z2-7]{26}$/);
		expect(plus.code).not.toBe(guest.code);
		expect(await ticketByCode(env.DB, plus.code)).toMatchObject({ kind: "plus_one", name: "Paid Plus" });

		const outbox = await env.DB.prepare("SELECT channel, template, status FROM outbox").all();
		expect(outbox.results).toEqual([
			{ channel: "email", template: "ticket", status: "pending" },
			{ channel: "email", template: "ticket", status: "pending" },
			{ channel: "whatsapp", template: "ticket", status: "pending" },
			{ channel: "whatsapp", template: "ticket", status: "pending" },
		]);
		expect(await placesLeft(env.DB, NOW + HOLD_MS * 10)).toBe(198);
	});

	it("freezes the price with the first paid Registration and logs the payment, both for the system", async () => {
		const { paystack, registrationId, reference } = await heldWithAttempt();
		paidAtPaystack(paystack, reference);

		await confirmPayment(env.DB, paystack.config, reference, NOW);

		expect((await getSettings(env.DB)).priceFrozen).toBe(true);
		const audit = await env.DB.prepare("SELECT actor_id, action, subject_type, subject_id, detail FROM audit_log ORDER BY id").all();
		expect(audit.results).toEqual([
			{
				actor_id: null,
				action: "registration.paid",
				subject_type: "registration",
				subject_id: registrationId,
				detail: JSON.stringify({ amountKobo: CHARGED, channel: "card" }),
			},
			{ actor_id: null, action: "settings.price_frozen", subject_type: "setting", subject_id: "price_kobo", detail: null },
		]);
	});

	it("refuses a payment Paystack reports in another currency, for another amount, unfinished, or under another reference", async () => {
		const cases = [
			{ currency: "USD" },
			{ amount: CHARGED - 100 },
			{ amount: CHARGED + 100 },
			{ status: "abandoned" },
			{ status: "failed" },
			{ reference: "ffa-somebody-else-1" },
		];
		for (const [i, overrides] of cases.entries()) {
			const { paystack, registrationId, reference } = await heldWithAttempt({ phone: `0803 000 05${String(i).padStart(2, "0")}` });
			paidAtPaystack(paystack, reference, overrides);
			const before = await counts();

			const result = await confirmPayment(env.DB, paystack.config, reference, NOW);

			expect(result.outcome, JSON.stringify(overrides)).toBe(
				"status" in overrides ? "not-paid" : "mismatch",
			);
			expect(await status(registrationId)).toBe("held");
			expect(await counts()).toEqual(before);
		}
	});

	it("changes nothing when the same payment is confirmed again, and does not ask Paystack again", async () => {
		const { paystack, reference } = await heldWithAttempt({ plusOne: true });
		paidAtPaystack(paystack, reference);
		await confirmPayment(env.DB, paystack.config, reference, NOW);
		const before = await counts();
		const callsBefore = paystack.calls.length;

		const again = await confirmPayment(env.DB, paystack.config, reference, NOW + 1000);

		expect(again.outcome).toBe("paid");
		expect(await counts()).toEqual(before);
		expect(paystack.calls).toHaveLength(callsBefore);
	});

	it("leaves the Hold untouched and says to retry when Paystack's verify API is down", async () => {
		const { paystack, registrationId, reference } = await heldWithAttempt();
		paidAtPaystack(paystack, reference);
		const before = await counts();

		for (const failure of [new Response("bad gateway", { status: 502 }), "network" as const]) {
			paystack.failWith = failure;
			expect(await confirmPayment(env.DB, paystack.config, reference, NOW)).toEqual({ outcome: "unavailable" });
		}
		expect(await status(registrationId)).toBe("held");
		expect(await counts()).toEqual(before);

		paystack.failWith = null;
		expect((await confirmPayment(env.DB, paystack.config, reference, NOW)).outcome).toBe("paid");
	});

	it("answers unknown for a reference we never issued, without asking Paystack", async () => {
		const paystack = fakePaystack();

		expect(await confirmPayment(env.DB, paystack.config, "ffa-not-ours-1", NOW)).toEqual({ outcome: "unknown" });
		expect(paystack.calls).toHaveLength(0);
	});
});

describe("a payment confirmed after its Hold ended", () => {
	it("still issues the Tickets when the Places are free", async () => {
		const { paystack, registrationId, reference } = await heldWithAttempt({ plusOne: true });
		paidAtPaystack(paystack, reference);
		await expireHolds(env.DB, NOW + HOLD_MS);
		expect(await status(registrationId)).toBe("expired");

		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + HOLD_MS + 60_000)).toEqual({
			outcome: "paid",
			registrationId,
		});
		expect((await counts()).tickets).toBe(2);
	});

	it("marks the Registration Needs refund, records the payment and issues no Ticket when the Places have gone", async () => {
		await env.DB.prepare("UPDATE settings SET capacity = 2 WHERE id = 1").run();
		const { paystack, registrationId, reference } = await heldWithAttempt({ plusOne: true });
		paidAtPaystack(paystack, reference);
		const later = NOW + HOLD_MS + 60_000;
		// Someone else takes the Places once the Hold has ended.
		const other = await createHold(
			env.DB,
			{ name: "Other Guest", phone: "0803 000 0499", email: "other@example.test", mailingList: false, plusOne: null },
			later,
		);
		expect(other.ok).toBe(true);

		expect(await confirmPayment(env.DB, paystack.config, reference, later)).toEqual({ outcome: "needs-refund", registrationId });
		expect(await status(registrationId)).toBe("needs_refund");
		const after = await counts();
		expect(after.tickets).toBe(0);
		expect(after.payments).toBe(1);
		expect(
			await env.DB.prepare("SELECT action FROM audit_log WHERE subject_id = ?1").bind(registrationId).first("action"),
		).toBe("registration.needs_refund");
		expect((await getSettings(env.DB)).priceFrozen).toBe(false);
	});
});

describe("paying with a Promoter Code", () => {
	/** ₦60,000 less 10%: what Paystack charges, its fee worked out on the discounted price. */
	const DISCOUNTED = withPaystackFee(5_400_000);

	it("asks Paystack for the discounted price plus its fee, and confirms that payment", async () => {
		await makePromoter(NOW, { code: "EKORUN", percent: 10 });
		const { paystack, registrationId, reference } = await heldWithAttempt({ code: "EKORUN" });
		paidAtPaystack(paystack, reference, { amount: DISCOUNTED });

		expect(await env.DB.prepare("SELECT amount_kobo FROM payment_attempts WHERE reference = ?1").bind(reference).first("amount_kobo")).toBe(DISCOUNTED);
		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "paid", registrationId });
	});

	it("refuses the full price for a discounted Registration", async () => {
		await makePromoter(NOW, { code: "EKORUN", percent: 10 });
		const { paystack, reference } = await heldWithAttempt({ code: "EKORUN" });
		paidAtPaystack(paystack, reference, { amount: CHARGED });

		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "mismatch" });
	});

	it("honours a late payment at the discounted price after another Guest took the code's last slot", async () => {
		await makePromoter(NOW, { code: "ONCE", percent: 10, maxRegistrations: 1 });
		const late = await heldWithAttempt({ code: "ONCE" });
		const later = NOW + HOLD_MS + 1;
		await expireHolds(env.DB, later);
		const other = await heldWithAttempt({ code: "ONCE", phone: "0803 000 0499", at: later });
		paidAtPaystack(other.paystack, other.reference, { amount: DISCOUNTED });
		await confirmPayment(env.DB, other.paystack.config, other.reference, later + 1000);
		paidAtPaystack(late.paystack, late.reference, { amount: DISCOUNTED });

		expect(await confirmPayment(env.DB, late.paystack.config, late.reference, later + 2000)).toEqual({
			outcome: "paid",
			registrationId: late.registrationId,
		});
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations WHERE status = 'paid' AND promoter_id IS NOT NULL").first("n")).toBe(2);
	});

	it("honours late payments only until the code is one over its limit, then marks them Needs refund", async () => {
		await makePromoter(NOW, { code: "CAPPED", percent: 10, maxRegistrations: 1 });
		// Two checkouts left unpaid until their Holds expire, each freeing the slot for the next.
		const first = await heldWithAttempt({ code: "CAPPED", phone: "0803 000 0481" });
		const second = await heldWithAttempt({ code: "CAPPED", phone: "0803 000 0482", at: NOW + HOLD_MS });
		const third = await heldWithAttempt({ code: "CAPPED", phone: "0803 000 0483", at: NOW + 2 * HOLD_MS });
		const later = NOW + 3 * HOLD_MS + 1;
		for (const late of [first, second, third]) paidAtPaystack(late.paystack, late.reference, { amount: DISCOUNTED });

		expect(await confirmPayment(env.DB, first.paystack.config, first.reference, later)).toMatchObject({ outcome: "paid" });
		expect(await confirmPayment(env.DB, second.paystack.config, second.reference, later + 1)).toMatchObject({ outcome: "paid" });
		expect(await confirmPayment(env.DB, third.paystack.config, third.reference, later + 2)).toEqual({
			outcome: "needs-refund",
			registrationId: third.registrationId,
		});
		expect(await status(third.registrationId)).toBe("needs_refund");
	});

	it("counts live Holds too, so late payments and a live Hold together never take a code past one over", async () => {
		await makePromoter(NOW, { code: "MIXED", percent: 10, maxRegistrations: 1 });
		// A and C are left unpaid until they expire; B is held once C's slot frees.
		const a = await heldWithAttempt({ code: "MIXED", phone: "0803 000 0485" });
		const c = await heldWithAttempt({ code: "MIXED", phone: "0803 000 0486", at: NOW + HOLD_MS });
		const b = await heldWithAttempt({ code: "MIXED", phone: "0803 000 0487", at: NOW + 2 * HOLD_MS });
		for (const held of [a, b, c]) paidAtPaystack(held.paystack, held.reference, { amount: DISCOUNTED });
		const during = NOW + 2 * HOLD_MS + 60_000;

		// A is late with B still held: one over. C would be two over. B is inside its 30 minutes.
		expect(await confirmPayment(env.DB, a.paystack.config, a.reference, during)).toMatchObject({ outcome: "paid" });
		expect(await confirmPayment(env.DB, c.paystack.config, c.reference, during + 1)).toMatchObject({ outcome: "needs-refund" });
		expect(await confirmPayment(env.DB, b.paystack.config, b.reference, during + 2)).toMatchObject({ outcome: "paid" });
		// The report leaves out the Registration marked Needs refund.
		expect((await listPromoters(env.DB, during + 3)).find((p) => p.code === "MIXED")).toMatchObject({ registrations: 2 });
	});

	it("lets the percentage change when the code's only Registration was paid too late and is being refunded", async () => {
		const promoter = await makePromoter(NOW, { code: "REFUNDONLY", percent: 10 });
		await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();
		const late = await heldWithAttempt({ code: "REFUNDONLY", phone: "0803 000 0488" });
		// Its Place goes to someone else while it waits, so the late payment is refunded.
		const other = await heldWithAttempt({ phone: "0803 000 0489", at: NOW + HOLD_MS });
		paidAtPaystack(other.paystack, other.reference);
		await confirmPayment(env.DB, other.paystack.config, other.reference, NOW + HOLD_MS + 1000);
		paidAtPaystack(late.paystack, late.reference, { amount: DISCOUNTED });
		expect(await confirmPayment(env.DB, late.paystack.config, late.reference, NOW + HOLD_MS + 2000)).toMatchObject({ outcome: "needs-refund" });

		const update = { name: "Refund Only", percent: 20, maxRegistrations: 20, endsAt: Date.parse("2026-12-04T23:59:00+01:00"), active: true, contactName: "", contactPhone: "", notes: "" };
		expect(await updatePromoter(env.DB, promoter.id, update, await promoterAdmin(NOW), NOW + HOLD_MS + 3000)).toEqual({ ok: true });
	});

	it("always pays a Hold still inside its 30 minutes, whatever the code's count", async () => {
		await makePromoter(NOW, { code: "LIVE", percent: 10, maxRegistrations: 1 });
		const live = await heldWithAttempt({ code: "LIVE", phone: "0803 000 0484" });
		paidAtPaystack(live.paystack, live.reference, { amount: DISCOUNTED });

		expect(await confirmPayment(env.DB, live.paystack.config, live.reference, NOW + 60_000)).toMatchObject({ outcome: "paid" });
	});
});

describe("confirmPayment for a Squad", () => {
	/** ₦200,000 for five, plus one Paystack fee of ₦2,150. */
	const SQUAD_CHARGED = 20_215_000;

	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM squads"),
			env.DB.prepare(
				`UPDATE settings SET price_kobo = 5000000, squad_price_kobo = 20000000, squads_on = 1, squad_price_frozen = 0,
				        sales_open_at = ?1, squads_end_at = ?2 WHERE id = 1`,
			).bind(NOW - 86_400_000, NOW + 86_400_000),
		]);
	});

	async function squadWithAttempt() {
		const paystack = fakePaystack();
		const hold = await createSquadHold(
			env.DB,
			{
				squadName: "Yaba Runners",
				lead: { name: "Ada Lead", phone: "0803 000 0501", email: "ada@example.test", mailingList: true },
				members: [
					{ name: "Bisi Two", phone: "0803 000 0502", email: "bisi@example.test" },
					{ name: "Chidi Three", phone: "0803 000 0503", email: "" },
					{ name: "Dayo Four", phone: "0803 000 0504", email: "" },
					{ name: "Efe Five", phone: "0803 000 0505", email: "" },
				],
			},
			NOW,
		);
		if (!hold.ok) throw new Error(`setup: ${hold.reason}`);
		const started = await startPayment(env.DB, paystack.config, hold.registrationId, ORIGIN, NOW);
		if (!started.ok) throw new Error("setup");
		paystack.transactions.set(started.reference, { status: "success", amount: SQUAD_CHARGED, currency: "NGN", reference: started.reference });
		return { paystack, squadId: hold.squadId, leadId: hold.registrationId, reference: started.reference };
	}

	it("makes all five paid with a Guest Ticket each, emails only members with an email, and messages all five", async () => {
		const { paystack, squadId, leadId, reference } = await squadWithAttempt();

		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "paid", registrationId: leadId });

		const { results: members } = await env.DB.prepare(
			`SELECT r.status, r.paid_at AS paidAt, t.kind, t.name, t.phone, t.email, t.code
			   FROM registrations r JOIN tickets t ON t.registration_id = r.id
			  WHERE r.squad_id = ?1 ORDER BY r.rowid`,
		)
			.bind(squadId)
			.all<{ status: string; paidAt: number; kind: string; name: string; phone: string; email: string | null; code: string }>();
		expect(members.map((m) => [m.status, m.paidAt, m.kind, m.name, m.phone, m.email])).toEqual([
			["paid", NOW + 60_000, "guest", "Ada Lead", "2348030000501", "ada@example.test"],
			["paid", NOW + 60_000, "guest", "Bisi Two", "2348030000502", "bisi@example.test"],
			["paid", NOW + 60_000, "guest", "Chidi Three", "2348030000503", null],
			["paid", NOW + 60_000, "guest", "Dayo Four", "2348030000504", null],
			["paid", NOW + 60_000, "guest", "Efe Five", "2348030000505", null],
		]);
		expect(new Set(members.map((m) => m.code)).size).toBe(5);
		expect(await env.DB.prepare("SELECT reference, registration_id AS id, amount_kobo AS amount FROM payments").all()).toMatchObject({
			results: [{ reference, id: leadId, amount: SQUAD_CHARGED }],
		});
		const { results: outbox } = await env.DB.prepare("SELECT channel, COUNT(*) AS n FROM outbox GROUP BY channel ORDER BY channel").all();
		expect(outbox).toEqual([
			{ channel: "email", n: 2 },
			{ channel: "whatsapp", n: 5 },
		]);
		expect(await placesLeft(env.DB, NOW + 2 * HOLD_MS)).toBe(195);
		// One entry per member, each with that member's Squad share, so the five add up to the Squad price.
		const { results: audit } = await env.DB.prepare("SELECT detail FROM audit_log WHERE action = 'registration.paid'").all<{ detail: string }>();
		expect(audit.map((a) => JSON.parse(a.detail))).toEqual(Array(5).fill({ amountKobo: 4_000_000, channel: "card", squad: true }));
	});

	it("freezes the Squad price and the Ticket price", async () => {
		const { paystack, reference } = await squadWithAttempt();

		await confirmPayment(env.DB, paystack.config, reference, NOW);

		expect(await getSettings(env.DB)).toMatchObject({ squadPriceFrozen: true, priceFrozen: true });
		expect(
			await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'settings.%' ORDER BY id").all(),
		).toMatchObject({ results: [{ action: "settings.price_frozen" }, { action: "settings.squad_price_frozen" }] });
	});

	it("upgrades a member's Free Workout Pass to that member's Ticket", async () => {
		const pass = await createSweatPass(
			env.DB,
			{ name: "Chidi Three", phone: "0803 000 0503", email: "chidi@example.test", forMinor: false, mailingList: false },
			NOW - 1000,
		);
		if (!pass.ok) throw new Error("setup");
		const { paystack, squadId, reference } = await squadWithAttempt();

		await confirmPayment(env.DB, paystack.config, reference, NOW);

		const upgraded = await env.DB.prepare("SELECT status, upgraded_registration_id AS id FROM sweat_passes").first<{ status: string; id: string }>();
		expect(upgraded?.status).toBe("upgraded");
		expect(
			await env.DB.prepare("SELECT guest_name FROM registrations WHERE id = ?1 AND squad_id = ?2").bind(upgraded?.id, squadId).first("guest_name"),
		).toBe("Chidi Three");
	});

	it("changes nothing when the same payment is confirmed again", async () => {
		const { paystack, leadId, reference } = await squadWithAttempt();
		await confirmPayment(env.DB, paystack.config, reference, NOW);
		const before = await counts();

		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 1000)).toEqual({ outcome: "paid", registrationId: leadId });
		expect(await counts()).toEqual(before);
		expect(before.tickets).toBe(5);
	});

	describe("paid after its 30 minutes", () => {
		const LATER = NOW + HOLD_MS + 60_000;
		const statuses = async (squadId: string) =>
			(await env.DB.prepare("SELECT status FROM registrations WHERE squad_id = ?1 ORDER BY rowid").bind(squadId).all<{ status: string }>()).results.map(
				(r) => r.status,
			);
		/** Another Guest and their Plus-One take 2 Places once the Squad's Hold has ended. */
		async function twoPlacesTakenLate() {
			const other = await createHold(
				env.DB,
				{ name: "Other Guest", phone: "0803 000 0599", email: "other@example.test", mailingList: false, plusOne },
				LATER,
			);
			if (!other.ok) throw new Error(`setup: ${other.reason}`);
		}

		it("pays all five and issues their Tickets when 5 Places are free outside the Squad", async () => {
			await env.DB.prepare("UPDATE settings SET capacity = 7 WHERE id = 1").run();
			const { paystack, squadId, leadId, reference } = await squadWithAttempt();
			await expireHolds(env.DB, NOW + HOLD_MS);
			await twoPlacesTakenLate();

			expect(await confirmPayment(env.DB, paystack.config, reference, LATER)).toEqual({ outcome: "paid", registrationId: leadId });
			expect(await statuses(squadId)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
			expect((await counts()).tickets).toBe(5);
		});

		it("marks all five Needs refund and lists the whole payment on Refunds as late when 4 Places are free outside the Squad", async () => {
			await env.DB.prepare("UPDATE settings SET capacity = 6 WHERE id = 1").run();
			const { paystack, squadId, leadId, reference } = await squadWithAttempt();
			await expireHolds(env.DB, NOW + HOLD_MS);
			await twoPlacesTakenLate();

			expect(await confirmPayment(env.DB, paystack.config, reference, LATER)).toEqual({ outcome: "needs-refund", registrationId: leadId });
			expect(await statuses(squadId)).toEqual(["needs_refund", "needs_refund", "needs_refund", "needs_refund", "needs_refund"]);
			expect(await counts()).toMatchObject({ tickets: 0, outbox: 0, payments: 1 });
			expect(await refundsDue(env.DB)).toMatchObject([{ reference, registrationId: leadId, reason: "late", amountKobo: SQUAD_CHARGED, refund: null }]);
			expect(await getSettings(env.DB)).toMatchObject({ squadPriceFrozen: false, priceFrozen: false });
		});

		it("pays all five when another Squad has taken the name since", async () => {
			const { paystack, squadId, leadId, reference } = await squadWithAttempt();
			await expireHolds(env.DB, NOW + HOLD_MS);
			const rival = await createSquadHold(
				env.DB,
				{
					squadName: "YABA RUNNERS",
					lead: { name: "Femi Lead", phone: "0803 000 0601", email: "femi@example.test", mailingList: false },
					members: ["0602", "0603", "0604", "0605"].map((p) => ({ name: "Rival Member", phone: `0803 000 ${p}`, email: "" })),
				},
				LATER,
			);
			expect(rival.ok).toBe(true);

			expect(await confirmPayment(env.DB, paystack.config, reference, LATER)).toEqual({ outcome: "paid", registrationId: leadId });
			expect(await statuses(squadId)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
		});

		it.each([
			["switched off", "UPDATE settings SET squads_on = 0 WHERE id = 1"],
			["past their end", `UPDATE settings SET squads_end_at = ${NOW + HOLD_MS} WHERE id = 1`],
		])("pays all five when Squads are %s by the time the payment arrives", async (_, close) => {
			const { paystack, squadId, leadId, reference } = await squadWithAttempt();
			await expireHolds(env.DB, NOW + HOLD_MS);
			await env.DB.prepare(close).run();

			expect(await confirmPayment(env.DB, paystack.config, reference, LATER)).toEqual({ outcome: "paid", registrationId: leadId });
			expect(await statuses(squadId)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
		});
	});
});
