import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { THE_SWEAT } from "../../src/lib/event";
import { onlineTakings } from "../../src/lib/online/takings";
import { placesLeft } from "../../src/lib/sales/places";
import { createSweatPass, maskEmail, RESEND_EVERY_MS, sweatPassByCode, type SweatPassInput } from "../../src/lib/sweat/passes";

const NOW = Date.parse("2026-10-29T10:00:00+01:00");
let n = 0;

const adult = (overrides: Partial<SweatPassInput> = {}): SweatPassInput => ({
	name: "Bisi Sweat",
	phone: `0803 100 ${String(++n).padStart(4, "0")}`,
	email: `bisi-${n}@example.test`,
	forMinor: false,
	mailingList: false,
	...overrides,
});

const messages = (code: string) =>
	env.DB.prepare(
		`SELECT o.channel, o.template, o.status FROM outbox o JOIN sweat_passes s ON s.id = o.sweat_pass_id WHERE s.code = ?1 ORDER BY o.id`,
	)
		.bind(code)
		.all()
		.then((r) => r.results);

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM outbox"), env.DB.prepare("DELETE FROM sweat_passes")]);
});

describe("a Sweat Pass", () => {
	it("is created with its own code, before paid sales open, and queues its email and WhatsApp message", async () => {
		const result = await createSweatPass(env.DB, adult({ name: "  Bisi   Sweat ", mailingList: true }), NOW);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.code).toMatch(/^[A-Z2-7]{26}$/);
		expect(await sweatPassByCode(env.DB, result.code)).toEqual({ code: result.code, name: "Bisi Sweat", forMinor: false, status: "active", ticketCode: null });
		expect(await messages(result.code)).toEqual([
			{ channel: "email", template: "sweat_pass", status: "pending" },
			{ channel: "whatsapp", template: "sweat_pass", status: "pending" },
		]);
		expect(await env.DB.prepare("SELECT mailing_list, mailing_list_at FROM sweat_passes").first()).toEqual({ mailing_list: 1, mailing_list_at: NOW });
	});

	it("names each field that is wrong, and writes nothing", async () => {
		expect(await createSweatPass(env.DB, adult({ name: " ", phone: "12", email: "nope" }), NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["name", "phone", "email"],
		});
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sweat_passes").first("n")).toBe(0);
	});

	it("gives an adult's phone or email one pass: a repeat resends it, masked, at most hourly", async () => {
		const first = adult();
		const made = await createSweatPass(env.DB, first, NOW);
		if (!made.ok) throw new Error("setup");

		const samePhone = await createSweatPass(env.DB, adult({ phone: first.phone }), NOW + 60_000);
		expect(samePhone).toEqual({ ok: false, reason: "already-has-one", maskedEmail: maskEmail(first.email) });
		const sameEmail = await createSweatPass(env.DB, adult({ email: first.email.toUpperCase() }), NOW + 120_000);
		expect(sameEmail).toMatchObject({ reason: "already-has-one" });

		// Within the hour of its first email nothing more is queued; after it, one resend.
		const emails = async () => (await messages(made.code)).filter((m) => m.channel === "email");
		expect(await emails()).toHaveLength(1);
		await createSweatPass(env.DB, adult({ phone: first.phone }), NOW + RESEND_EVERY_MS + 1);
		expect(await emails()).toHaveLength(2);
		await createSweatPass(env.DB, adult({ phone: first.phone }), NOW + RESEND_EVERY_MS + 2);
		expect(await emails()).toHaveLength(2);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sweat_passes").first("n")).toBe(1);
	});

	it("lets a parent or guardian sign up several children with their own phone and email, one pass per name", async () => {
		const guardian = adult();
		await createSweatPass(env.DB, guardian, NOW);
		const child = { ...guardian, name: "Tolu Sweat", forMinor: true };

		const tolu = await createSweatPass(env.DB, child, NOW);
		const kemi = await createSweatPass(env.DB, { ...child, name: "Kemi Sweat" }, NOW);
		const again = await createSweatPass(env.DB, { ...child, name: "tolu sweat" }, NOW);

		expect(tolu.ok && kemi.ok).toBe(true);
		expect(again).toMatchObject({ reason: "already-has-one" });
		if (tolu.ok) expect(await sweatPassByCode(env.DB, tolu.code)).toMatchObject({ name: "Tolu Sweat", forMinor: true });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM sweat_passes").first("n")).toBe(3);
	});

	it("closes when The Sweat ends", async () => {
		expect((await createSweatPass(env.DB, adult(), THE_SWEAT.endsAt - 1)).ok).toBe(true);
		expect(await createSweatPass(env.DB, adult(), THE_SWEAT.endsAt)).toEqual({ ok: false, reason: "closed" });
	});

	it("takes no Place and no money, however many there are", async () => {
		const places = await placesLeft(env.DB, NOW);
		const takings = await onlineTakings(env.DB);
		for (let i = 0; i < 25; i++) await createSweatPass(env.DB, adult(), NOW);

		expect(await placesLeft(env.DB, NOW)).toBe(places);
		expect(await onlineTakings(env.DB)).toEqual(takings);
	});

	it("shows only a masked email back", () => {
		expect(maskEmail("bisi@example.com")).toBe("b•••@example.com");
		expect(maskEmail("@odd")).toBe("your email");
	});
});
