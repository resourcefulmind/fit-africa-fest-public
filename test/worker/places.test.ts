import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { placesLeft } from "../../src/lib/sales/places";

// This file owns its D1 (storage is isolated per test file), so it may set a
// small capacity and clear registrations between tests.
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const MINUTE = 60_000;
let repId: number;

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM tickets"), env.DB.prepare("DELETE FROM registrations")]);
	if (repId === undefined) {
		await addStaff(env.DB, { email: "places-rep@example.test", name: "Places Rep", role: "rep" }, NOW);
		repId = (await findActiveStaff(env.DB, "places-rep@example.test"))!.id;
	}
});

async function setCapacity(capacity: number) {
	await env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity).run();
}

const sale = (overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId,
	name: "Test Guest",
	phone: "08030000002",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

/**
 * Online Registrations arrive with ticket #8; until then these rows stand in
 * for a Hold (or a paid online Registration) taking one or two Places.
 */
async function seedOnline(status: "held" | "paid" | "expired" | "needs_refund", opts: { plusOne?: boolean; holdExpiresAt?: number } = {}) {
	await env.DB.prepare(
		`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email,
		   has_plus_one, amount_due, hold_expires_at, paid_at, created_at)
		 VALUES (?1, ?2, 'online', 'Seed Guest', '2348030000003', 'seed@example.test', ?3, 6000000, ?4, ?5, ?6)`,
	)
		.bind(
			crypto.randomUUID(),
			status,
			opts.plusOne ? 1 : 0,
			opts.holdExpiresAt ?? (status === "paid" ? null : NOW + 30 * MINUTE),
			status === "paid" ? NOW - MINUTE : null,
			NOW - 10 * MINUTE,
		)
		.run();
}

describe("Places", () => {
	it("refuses an Assisted Sale once every Place is taken, and writes nothing", async () => {
		await setCapacity(3);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);
		expect(await placesLeft(env.DB, NOW)).toBe(0);

		expect(await recordAssistedSale(env.DB, sale(), NOW)).toEqual({ ok: false, reason: "sold-out" });
		expect(await placesLeft(env.DB, NOW)).toBe(0);
	});

	it("counts a Plus-One as a second Place", async () => {
		await setCapacity(3);
		await seedOnline("paid", { plusOne: true });
		expect(await placesLeft(env.DB, NOW)).toBe(1);

		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(false);
	});

	it("counts unexpired Holds as taken, and frees the Places of expired, lapsed and refunded ones", async () => {
		await setCapacity(2);
		await seedOnline("held", { plusOne: true, holdExpiresAt: NOW + MINUTE });
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(false);

		// The same Hold one millisecond past its expiry, before the cron marks it.
		expect((await recordAssistedSale(env.DB, sale(), NOW + MINUTE)).ok).toBe(true);

		await setCapacity(2);
		await env.DB.prepare("DELETE FROM tickets").run();
		await env.DB.prepare("DELETE FROM registrations").run();
		await seedOnline("expired", { plusOne: true, holdExpiresAt: NOW - MINUTE });
		await seedOnline("needs_refund", { holdExpiresAt: NOW - MINUTE });
		expect(await placesLeft(env.DB, NOW)).toBe(2);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);
	});

	it("lets only one of many Reps racing for the last Place succeed", async () => {
		await setCapacity(5);
		for (let i = 0; i < 4; i++) await seedOnline("paid");

		const results = await Promise.all(Array.from({ length: 10 }, () => recordAssistedSale(env.DB, sale(), NOW)));

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok)).toEqual(Array(9).fill({ ok: false, reason: "sold-out" }));
		expect(await placesLeft(env.DB, NOW)).toBe(0);
		const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets").first<{ n: number }>())!;
		expect(n).toBe(1);
	});
});
