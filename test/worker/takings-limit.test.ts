import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { checkoutAvailability, startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold, HOLD_MS, type RegisterInput } from "../../src/lib/online/hold";
import { onlineTakings } from "../../src/lib/online/takings";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSquadHold } from "../../src/lib/squads/hold";
import { fakePaystack } from "./fake-paystack";
import { makePromoter } from "./promoter-helpers";

/** The ₦60,000 ticket, and with a ₦50,000 room, as Paystack charges them: its fee included. */
const CHARGED = withPaystackFee(6_000_000);
const ROOM_CHARGED = withPaystackFee(11_000_000);

const NOW = Date.parse("2026-11-14T11:00:00+01:00");
const ORIGIN = "https://fitafricafest.com";
let n = 0;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM squads"),
		env.DB.prepare("DELETE FROM promoters"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = 6000000, price_frozen = 0,
			        room_price_kobo = NULL, room_block = NULL, room_cutoff_at = NULL,
			        squads_on = 0, squad_price_kobo = 20000000, squad_price_frozen = 0 WHERE id = 1`,
		),
	]);
});

const guest = (overrides: Partial<RegisterInput> = {}): RegisterInput => ({
	name: "Takings Guest",
	phone: `0803 100 ${String(++n).padStart(4, "0")}`,
	email: `takings-${n}@example.test`,
	mailingList: false,
	plusOne: null,
	...overrides,
});

/**
 * Money Paystack already verified, as earlier paid Registrations would have
 * left it: one paid online Registration and its `payments` row per amount.
 * Large sums cannot come through the ₦60,000 Register form in a test, so they
 * are written as `confirmPayment` writes them.
 */
async function verifiedEarlier(...amountsKobo: number[]) {
	for (const amount of amountsKobo) {
		const id = crypto.randomUUID();
		const reference = `ffa-${id}-1`;
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due,
				                            paystack_reference, payment_attempts, paid_at, created_at)
				 VALUES (?1, 'paid', 'online', 'Earlier Guest', ?2, 'earlier@example.test', ?3, ?4, 1, ?5, ?5)`,
			).bind(id, `23480310${String(++n).padStart(5, "0")}`, amount, reference, NOW - 86_400_000),
			env.DB.prepare(
				`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, created_at)
				 VALUES (?1, ?2, 1, ?3, ?4)`,
			).bind(reference, id, amount, NOW - 86_400_000),
			env.DB.prepare(
				`INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, verified_at, raw)
				 VALUES (?1, ?2, ?3, 'NGN', 'card', ?4, '{}')`,
			).bind(reference, id, amount, NOW - 86_400_000),
		]);
	}
}

/** A Guest who pays ₦60,000 online through the real path. */
async function paidOnline(now = NOW) {
	const paystack = fakePaystack();
	const hold = await createHold(env.DB, guest(), now);
	if (!hold.ok) throw new Error(`setup: ${hold.reason}`);
	const started = await startPayment(env.DB, paystack.config, hold.registrationId, ORIGIN, now);
	if (!started.ok) throw new Error("setup");
	paystack.transactions.set(started.reference, { status: "success", amount: CHARGED, currency: "NGN", reference: started.reference });
	expect((await confirmPayment(env.DB, paystack.config, started.reference, now)).outcome).toBe("paid");
}

async function assistedSale(now = NOW) {
	const email = `takings-rep-${++n}@example.test`;
	await addStaff(env.DB, { email, name: "Takings Rep", role: "rep" }, now);
	const rep = (await findActiveStaff(env.DB, email))!;
	const sale = await recordAssistedSale(
		env.DB,
		{ saleId: crypto.randomUUID(), repId: rep.id, name: "Shop Guest", phone: `0803 200 ${String(++n).padStart(4, "0")}`, email: "", payment: "cash", note: "", mailingList: false },
		now,
	);
	if (!sale.ok) throw new Error("setup: sale refused");
}

describe("Online Takings", () => {
	it("counts only money Paystack verified: not Assisted Sales, and not Holds still being paid for", async () => {
		await paidOnline();
		await assistedSale();
		const held = await createHold(env.DB, guest(), NOW);
		expect(held.ok).toBe(true);

		expect(await onlineTakings(env.DB)).toMatchObject({ takingsKobo: CHARGED, warning: false });
	});

	it("warns Admins from ₦6,500,000 exactly, not a kobo before", async () => {
		await verifiedEarlier(649_999_999);
		expect(await onlineTakings(env.DB)).toEqual({
			takingsKobo: 649_999_999,
			limitKobo: 800_000_000,
			warnFromKobo: 650_000_000,
			warning: false,
		});

		await verifiedEarlier(1);
		expect(await onlineTakings(env.DB)).toMatchObject({ takingsKobo: 650_000_000, warning: true });
	});
});

describe("the takings limit on online checkout", () => {
	it("holds a Registration that takes Online Takings to exactly ₦8,000,000, and refuses one kobo more", async () => {
		await verifiedEarlier(800_000_000 - CHARGED);
		expect(await createHold(env.DB, guest(), NOW)).toMatchObject({ ok: true, amountKobo: 6_000_000 });

		await env.DB.prepare("DELETE FROM registrations WHERE status = 'held'").run();
		await verifiedEarlier(1);
		expect(await createHold(env.DB, guest(), NOW)).toEqual({ ok: false, reason: "takings-limit" });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations WHERE status = 'held'").first("n")).toBe(0);
	});

	it("counts live online Holds as money on its way, so two Guests cannot both pay past the limit", async () => {
		await verifiedEarlier(800_000_000 - 2 * CHARGED);
		expect((await createHold(env.DB, guest(), NOW)).ok).toBe(true);
		expect((await createHold(env.DB, guest(), NOW)).ok).toBe(true);

		expect(await createHold(env.DB, guest(), NOW)).toEqual({ ok: false, reason: "takings-limit" });
		// Once a Hold lapses unpaid, its money is no longer on its way.
		expect((await createHold(env.DB, guest(), NOW + HOLD_MS)).ok).toBe(true);
	});

	it("lets only one of many Guests racing for the last ₦60,000 under the limit through", async () => {
		await verifiedEarlier(800_000_000 - CHARGED);

		const results = await Promise.all(Array.from({ length: 8 }, () => createHold(env.DB, guest(), NOW)));

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok && r.reason === "takings-limit")).toHaveLength(7);
	});

	it("leaves Assisted Sales selling past the limit", async () => {
		await verifiedEarlier(800_000_000);

		await assistedSale();

		expect(
			await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations WHERE channel = 'assisted' AND status = 'paid'").first("n"),
		).toBe(1);
	});

	it("withdraws online checkout from the Register page once one more ticket would pass the limit", async () => {
		const configured = { paystack: true, botCheck: true };
		await verifiedEarlier(800_000_000 - CHARGED);
		expect(await checkoutAvailability(env.DB, configured, NOW)).toEqual({ open: true });

		await verifiedEarlier(1);
		expect(await checkoutAvailability(env.DB, configured, NOW)).toEqual({ open: false, reason: "takings-limit" });
	});

	it("keeps online checkout open for a Promoter Code whose discounted price still fits under the limit", async () => {
		const configured = { paystack: true, botCheck: true };
		await makePromoter(NOW, { code: "HALF", percent: 50 });
		await makePromoter(NOW, { code: "HALFENDED", percent: 50, endsAt: NOW });
		// Room for ₦30,000 and its fee, not for ₦60,000.
		await verifiedEarlier(800_000_000 - withPaystackFee(3_000_000));

		expect(await checkoutAvailability(env.DB, configured, NOW)).toEqual({ open: false, reason: "takings-limit" });
		expect(await checkoutAvailability(env.DB, configured, NOW, "half")).toEqual({ open: true });
		expect(await checkoutAvailability(env.DB, configured, NOW, "HALFENDED")).toEqual({ open: false, reason: "takings-limit" });
		expect(await createHold(env.DB, guest({ code: "HALF" }), NOW)).toMatchObject({ ok: true });
	});

	it("says Sold Out rather than the limit when there are no Places either", async () => {
		await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();
		await verifiedEarlier(800_000_000);

		expect(await createHold(env.DB, guest(), NOW)).toEqual({ ok: false, reason: "sold-out" });
	});
});

describe("the takings limit with a room in the amount", () => {
	const offerRooms = () =>
		env.DB.prepare("UPDATE settings SET room_price_kobo = 5000000, room_block = 10 WHERE id = 1").run();

	it("checks the Ticket price plus the room price and Paystack's fee, the same amount Paystack charges", async () => {
		await offerRooms();
		await verifiedEarlier(800_000_000 - ROOM_CHARGED);

		const held = await createHold(env.DB, guest({ room: true }), NOW);
		expect(held).toMatchObject({ ok: true, amountKobo: 11_000_000 });
	});

	it("refuses a room Hold one kobo past the limit, writing nothing, while the Ticket alone still fits", async () => {
		await offerRooms();
		await verifiedEarlier(800_000_000 - ROOM_CHARGED + 1);
		const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations").first("n");

		expect(await createHold(env.DB, guest({ room: true }), NOW)).toEqual({ ok: false, reason: "takings-limit" });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations").first("n")).toBe(before);
		expect((await createHold(env.DB, guest(), NOW)).ok).toBe(true);
	});

	it("counts a live room Hold's whole amount as money on its way", async () => {
		await offerRooms();
		await verifiedEarlier(800_000_000 - ROOM_CHARGED - CHARGED + 1);
		expect((await createHold(env.DB, guest({ room: true }), NOW)).ok).toBe(true);

		expect(await createHold(env.DB, guest(), NOW)).toEqual({ ok: false, reason: "takings-limit" });
	});

	it("names the room refusal rather than the limit when rooms are not on offer", async () => {
		await env.DB.prepare("UPDATE settings SET room_price_kobo = 5000000, room_block = 0 WHERE id = 1").run();
		await verifiedEarlier(800_000_000);

		expect(await createHold(env.DB, guest({ room: true }), NOW)).toEqual({ ok: false, reason: "rooms-closed" });
	});
});

describe("the takings limit with a live Squad Hold", () => {
	/** ₦200,000 for five, plus one Paystack fee of ₦2,150: what the Squad Lead is asked to pay. */
	const SQUAD_CHARGED = 20_215_000;

	// NOW is after sales open and before Squads end, as migrated.
	beforeEach(async () => {
		await env.DB.prepare("UPDATE settings SET squads_on = 1 WHERE id = 1").run();
	});

	const member = () => ({ name: "Takings Member", phone: `0803 300 ${String(++n).padStart(4, "0")}`, email: "" });

	it("counts the Squad as one ₦200,000 payment with one fee, not five shares with a fee each", async () => {
		await verifiedEarlier(800_000_000 - SQUAD_CHARGED - CHARGED);
		const squad = await createSquadHold(
			env.DB,
			{
				squadName: "Takings Squad",
				lead: { name: "Takings Lead", phone: `0803 300 ${String(++n).padStart(4, "0")}`, email: "lead@example.test", mailingList: false },
				members: [member(), member(), member(), member()],
			},
			NOW,
		);
		expect(squad.ok).toBe(true);

		expect((await createHold(env.DB, guest(), NOW)).ok).toBe(true);

		await env.DB.prepare("DELETE FROM registrations WHERE status = 'held' AND squad_id IS NULL").run();
		await verifiedEarlier(1);
		expect(await createHold(env.DB, guest(), NOW)).toEqual({ ok: false, reason: "takings-limit" });
	});
});
