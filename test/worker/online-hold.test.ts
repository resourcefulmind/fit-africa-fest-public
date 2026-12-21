import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createHold, expireHolds, HOLD_MS, type RegisterInput } from "../../src/lib/online/hold";
import { placesLeft } from "../../src/lib/sales/places";
import { makePromoter } from "./promoter-helpers";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM promoters"),
		env.DB.prepare("UPDATE settings SET capacity = 200, price_kobo = 6000000, room_price_kobo = 5000000, room_block = 3, room_cutoff_at = ?1 WHERE id = 1").bind(Date.parse("2026-11-21T00:00:00+01:00")),
	]);
});

const setCapacity = (capacity: number) =>
	env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity).run();

const input = (overrides: Partial<RegisterInput> = {}): RegisterInput => ({
	name: "Online Guest",
	phone: "0803 000 0100",
	email: "online-guest@example.test",
	mailingList: false,
	plusOne: null,
	...overrides,
});

const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations").first<number>("n")) ?? 0;

describe("createHold", () => {
	it("holds one Place for 30 minutes at the current price, with no Ticket yet", async () => {
		const result = await createHold(env.DB, input({ name: "  Ada Online ", email: " Ada@Example.TEST " }), NOW);

		expect(result).toMatchObject({ ok: true, amountKobo: 6000000, holdExpiresAt: NOW + 30 * 60 * 1000 });
		expect(HOLD_MS).toBe(30 * 60 * 1000);
		expect(await placesLeft(env.DB, NOW)).toBe(199);
		const row = await env.DB.prepare("SELECT * FROM registrations").first<Record<string, unknown>>();
		expect(row).toMatchObject({
			status: "held",
			channel: "online",
			rep_id: null,
			guest_name: "Ada Online",
			guest_phone: "2348030000100",
			guest_email: "ada@example.test",
			has_plus_one: 0,
			amount_due: 6000000,
			mailing_list: 0,
			mailing_list_source: null,
		});
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets").first("n")).toBe(0);
	});

	it("holds two Places for a Guest with a Plus-One and keeps the Plus-One for their Ticket later", async () => {
		const result = await createHold(
			env.DB,
			input({ plusOne: { name: " Bola Plus ", phone: "+234 803 000 0101", email: "" } }),
			NOW,
		);

		expect(result.ok).toBe(true);
		expect(await placesLeft(env.DB, NOW)).toBe(198);
		expect(
			await env.DB.prepare("SELECT has_plus_one, plus_one_name, plus_one_phone, plus_one_email FROM registrations").first(),
		).toEqual({ has_plus_one: 1, plus_one_name: "Bola Plus", plus_one_phone: "2348030000101", plus_one_email: null });
	});

	it("records the Guest's ticked Mailing List box as their own online consent", async () => {
		await createHold(env.DB, input({ mailingList: true }), NOW);

		expect(await env.DB.prepare("SELECT mailing_list, mailing_list_at, mailing_list_source FROM registrations").first()).toEqual({
			mailing_list: 1,
			mailing_list_at: NOW,
			mailing_list_source: "online",
		});
	});

	it("requires a name, a usable phone and an email online, and checks the Plus-One the same way, writing nothing", async () => {
		const result = await createHold(
			env.DB,
			input({ name: " ", phone: "12", email: "", plusOne: { name: "", phone: "0803 000 0101", email: "nope" } }),
			NOW,
		);

		expect(result).toEqual({ ok: false, reason: "invalid", fields: ["name", "phone", "email", "plusOneName", "plusOneEmail"] });
		expect(await count()).toBe(0);
	});

	it("reports Sold Out with nothing written when no Place is free", async () => {
		await setCapacity(1);
		expect((await createHold(env.DB, input(), NOW)).ok).toBe(true);

		expect(await createHold(env.DB, input({ phone: "0803 000 0102" }), NOW)).toEqual({ ok: false, reason: "sold-out" });
		expect(await count()).toBe(1);
	});

	it("refuses a Plus-One when only one Place is left, saying the Guest alone would fit", async () => {
		await setCapacity(1);

		expect(
			await createHold(env.DB, input({ plusOne: { name: "Late Plus", phone: "0803 000 0103", email: "" } }), NOW),
		).toEqual({ ok: false, reason: "one-place-left" });
		expect(await count()).toBe(0);
	});

	it("lets only one of many Guests racing for the last Place hold it", async () => {
		await setCapacity(1);

		const results = await Promise.all(
			Array.from({ length: 10 }, (_, i) => createHold(env.DB, input({ phone: `0803 000 02${String(i).padStart(2, "0")}` }), NOW)),
		);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(await count()).toBe(1);
		expect(await placesLeft(env.DB, NOW)).toBe(0);
	});

	it("writes nothing before the sales opening time in settings, read in Lagos time, and holds from that instant", async () => {
		const opens = Date.parse("2026-11-01T00:00:00+01:00");
		expect((await env.DB.prepare("SELECT sales_open_at FROM settings").first("sales_open_at"))).toBe(opens);

		expect(await createHold(env.DB, input(), Date.parse("2026-10-31T23:59:59.999+01:00"))).toEqual({
			ok: false,
			reason: "not-open-yet",
		});
		expect(await count()).toBe(0);
		expect((await createHold(env.DB, input(), opens)).ok).toBe(true);
	});

	it("frees a Hold's Places once its 30 minutes are up", async () => {
		await setCapacity(1);
		await createHold(env.DB, input(), NOW);

		expect((await createHold(env.DB, input({ phone: "0803 000 0104" }), NOW + HOLD_MS - 1)).ok).toBe(false);
		expect((await createHold(env.DB, input({ phone: "0803 000 0104" }), NOW + HOLD_MS)).ok).toBe(true);
	});
});

describe("expireHolds", () => {
	it("marks unpaid Holds past their 30 minutes expired, logs each for the system, and leaves live Holds alone", async () => {
		const old = await createHold(env.DB, input(), NOW);
		const live = await createHold(env.DB, input({ phone: "0803 000 0105" }), NOW + 60_000);
		if (!old.ok || !live.ok) throw new Error("setup");

		expect(await expireHolds(env.DB, NOW + HOLD_MS)).toBe(1);
		expect(await expireHolds(env.DB, NOW + HOLD_MS)).toBe(0);

		const statuses = await env.DB.prepare("SELECT id, status FROM registrations ORDER BY created_at").all();
		expect(statuses.results).toEqual([
			{ id: old.registrationId, status: "expired" },
			{ id: live.registrationId, status: "held" },
		]);
		const audit = await env.DB.prepare("SELECT actor_id, action, subject_type, subject_id FROM audit_log").all();
		expect(audit.results).toEqual([
			{ actor_id: null, action: "registration.hold_expired", subject_type: "registration", subject_id: old.registrationId },
		]);
	});
});

describe("createHold with a Promoter Code", () => {
	const registration = () =>
		env.DB.prepare("SELECT promoter_id AS promoterId, discount_kobo AS discountKobo, amount_due AS amountDue FROM registrations").first();

	it("takes the code's percentage off the Ticket price, typed in any case, and records the Promoter", async () => {
		const promoter = await makePromoter(NOW, { code: "EKORUN", percent: 15 });

		const result = await createHold(env.DB, input({ code: " ekorun " }), NOW);

		// 15% of ₦60,000 is ₦9,000, so the Guest owes ₦51,000.
		expect(result).toMatchObject({ ok: true, amountKobo: 5100000 });
		expect(await registration()).toEqual({ promoterId: promoter.id, discountKobo: 900000, amountDue: 5100000 });
	});

	it("rounds the discount down to whole naira", async () => {
		await env.DB.prepare("UPDATE settings SET price_kobo = 4999950 WHERE id = 1").run();
		await makePromoter(NOW, { code: "ODD", percent: 13 });

		await createHold(env.DB, input({ code: "ODD" }), NOW);

		// 13% of ₦49,999.50 is ₦6,499.935: the Guest gets ₦6,499 off.
		expect(await registration()).toMatchObject({ discountKobo: 649900, amountDue: 4999950 - 649900 });
	});

	it("leaves the room at full price", async () => {
		await makePromoter(NOW, { code: "EKORUN", percent: 10 });

		await createHold(env.DB, input({ code: "EKORUN", room: true }), NOW);

		// ₦60,000 less ₦6,000, plus the ₦50,000 room.
		expect(await registration()).toMatchObject({ discountKobo: 600000, amountDue: 5400000 + 5000000 });
	});

	it("counts a Registration once on the limit with or without a Plus-One", async () => {
		await makePromoter(NOW, { code: "PAIR", maxRegistrations: 1 });

		const pair = await createHold(env.DB, input({ code: "PAIR", plusOne: { name: "Bola Plus", phone: "0803 000 0101", email: "" } }), NOW);
		const next = await createHold(env.DB, input({ code: "PAIR", phone: "0803 000 0102" }), NOW);

		expect(pair.ok).toBe(true);
		expect(next).toEqual({ ok: false, reason: "code-used-up" });
	});

	it("frees a slot when a Hold on the code expires", async () => {
		await makePromoter(NOW, { code: "ONCE", maxRegistrations: 1 });
		await createHold(env.DB, input({ code: "ONCE" }), NOW);

		expect(await createHold(env.DB, input({ code: "ONCE" }), NOW + HOLD_MS - 1)).toEqual({ ok: false, reason: "code-used-up" });
		expect(await createHold(env.DB, input({ code: "ONCE" }), NOW + HOLD_MS)).toMatchObject({ ok: true });
	});

	it("gives the last slot to only one of two Guests holding at once", async () => {
		await makePromoter(NOW, { code: "LAST", maxRegistrations: 1 });

		const results = await Promise.all([
			createHold(env.DB, input({ code: "LAST", phone: "0803 000 0111" }), NOW),
			createHold(env.DB, input({ code: "LAST", phone: "0803 000 0112" }), NOW),
		]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "code-used-up" }]);
	});

	it("matches a typed code whole, so a longer typo is unknown rather than another Promoter's code", async () => {
		await makePromoter(NOW, { name: "Ekorun Run Club", code: "" });

		expect(await createHold(env.DB, input({ code: "EKORUNRUNCLUBS" }), NOW)).toEqual({ ok: false, reason: "code-unknown" });
		expect(await createHold(env.DB, input({ code: "ekorun run clu" }), NOW)).toMatchObject({ ok: true });
	});

	it("refuses an unknown or ended code, writing nothing, and the Guest can still hold at full price", async () => {
		await makePromoter(NOW, { code: "ENDED", endsAt: NOW });

		expect(await createHold(env.DB, input({ code: "NOSUCH" }), NOW)).toEqual({ ok: false, reason: "code-unknown" });
		expect(await createHold(env.DB, input({ code: "ENDED" }), NOW)).toEqual({ ok: false, reason: "code-ended" });
		expect(await count()).toBe(0);
		expect(await createHold(env.DB, input({ code: "" }), NOW)).toMatchObject({ ok: true, amountKobo: 6000000 });
		expect(await registration()).toEqual({ promoterId: null, discountKobo: 0, amountDue: 6000000 });
	});
});
