import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { repBalance } from "../../src/lib/handovers";
import { createHold } from "../../src/lib/online/hold";
import { recordAssistedSale, saleFor, type SaleInput } from "../../src/lib/sales/assisted-sale";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const CUTOFF = Date.parse("2026-11-21T00:00:00+01:00");
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM handovers"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = 6000000,
			        room_price_kobo = 5000000, room_block = 2, room_cutoff_at = ?1 WHERE id = 1`,
		).bind(CUTOFF),
	]);
	if (rep === undefined) {
		await addStaff(env.DB, { email: "room-rep@example.test", name: "Room Rep", role: "rep" }, NOW);
		rep = (await findActiveStaff(env.DB, "room-rep@example.test"))!;
	}
});

const sale = (overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId: rep.id,
	name: "Room Buyer",
	phone: "0803 000 0600",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	room: true,
	...overrides,
});

const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations").first<number>("n")) ?? 0;

describe("a room on an Assisted Sale", () => {
	it("records the room, and the Rep owes the Ticket price plus the room price", async () => {
		const result = await recordAssistedSale(env.DB, sale(), NOW);
		if (!result.ok) throw new Error(result.reason);

		expect(await saleFor(env.DB, result.registrationId, rep)).toMatchObject({ room: true, amountKobo: 11000000 });
		expect(await repBalance(env.DB, rep.id)).toBe(11000000);
	});

	it("shares the Room Block with online Holds and refuses a room once it is gone, writing nothing", async () => {
		await createHold(
			env.DB,
			{ name: "Online Room", phone: "0803 000 0610", email: "online-room@example.test", mailingList: false, plusOne: null, room: true },
			NOW,
		);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);

		expect(await recordAssistedSale(env.DB, sale(), NOW)).toEqual({ ok: false, reason: "rooms-sold-out" });
		expect(await count()).toBe(2);
		expect((await recordAssistedSale(env.DB, sale({ room: false }), NOW)).ok).toBe(true);
	});

	it("lets exactly the Room Block's rooms through when Reps race for them", async () => {
		const results = await Promise.all(Array.from({ length: 6 }, () => recordAssistedSale(env.DB, sale(), NOW)));

		expect(results.filter((r) => r.ok)).toHaveLength(2);
		expect(results.filter((r) => !r.ok && r.reason === "rooms-sold-out")).toHaveLength(4);
	});

	it("refuses a room from the Room Cut-off on", async () => {
		expect((await recordAssistedSale(env.DB, sale(), CUTOFF - 1)).ok).toBe(true);

		expect(await recordAssistedSale(env.DB, sale(), CUTOFF)).toEqual({ ok: false, reason: "rooms-closed" });
	});

	it("refuses a room while rooms are not offered", async () => {
		await env.DB.prepare("UPDATE settings SET room_price_kobo = NULL WHERE id = 1").run();

		expect(await recordAssistedSale(env.DB, sale(), NOW)).toEqual({ ok: false, reason: "rooms-closed" });
		expect(await count()).toBe(0);
	});

	it("returns the first result when a sale with a room is submitted twice", async () => {
		const input = sale();
		const first = await recordAssistedSale(env.DB, input, NOW);

		expect(await recordAssistedSale(env.DB, input, NOW)).toEqual(first);
		expect(await count()).toBe(1);
	});
});
