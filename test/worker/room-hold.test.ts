import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createHold, type RegisterInput } from "../../src/lib/online/hold";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
// Rooms close at the start of 21 November, Lagos time: the last day to add one is 20 November.
const CUTOFF = Date.parse("2026-11-21T00:00:00+01:00");

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = 6000000,
			        room_price_kobo = 5000000, room_block = 3, room_cutoff_at = ?1 WHERE id = 1`,
		).bind(CUTOFF),
	]);
});

const input = (overrides: Partial<RegisterInput> = {}): RegisterInput => ({
	name: "Room Guest",
	phone: "0803 000 0300",
	email: "room-guest@example.test",
	mailingList: false,
	plusOne: null,
	room: true,
	...overrides,
});

const rooms = (values: { price: number | null; block: number | null; cutoff: number | null }) =>
	env.DB.prepare("UPDATE settings SET room_price_kobo = ?1, room_block = ?2, room_cutoff_at = ?3 WHERE id = 1")
		.bind(values.price, values.block, values.cutoff)
		.run();

const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations").first<number>("n")) ?? 0;

describe("a room on an online Hold", () => {
	it("holds a room with the Places and charges the Ticket price plus the room price", async () => {
		const result = await createHold(env.DB, input(), NOW);

		expect(result).toMatchObject({ ok: true, amountKobo: 11000000 });
		expect(await env.DB.prepare("SELECT has_room, amount_due FROM registrations").first()).toEqual({
			has_room: 1,
			amount_due: 11000000,
		});
	});

	it("refuses a room once the Room Block is taken or held, writing nothing, while Guests without a room still register", async () => {
		for (const n of [1, 2, 3]) expect((await createHold(env.DB, input({ phone: `0803 000 031${n}` }), NOW)).ok).toBe(true);

		expect(await createHold(env.DB, input(), NOW)).toEqual({ ok: false, reason: "rooms-sold-out" });
		expect(await count()).toBe(3);
		expect((await createHold(env.DB, input({ room: false }), NOW)).ok).toBe(true);
	});

	it("gives a room back when its Hold expires unpaid", async () => {
		for (const n of [1, 2, 3]) await createHold(env.DB, input({ phone: `0803 000 031${n}` }), NOW);

		expect((await createHold(env.DB, input(), NOW + 30 * 60 * 1000)).ok).toBe(true);
	});

	it("lets exactly the Room Block's rooms through when Guests race for the last ones", async () => {
		const results = await Promise.all(
			Array.from({ length: 8 }, (_, n) => createHold(env.DB, input({ phone: `0803 000 032${n}` }), NOW)),
		);

		expect(results.filter((r) => r.ok)).toHaveLength(3);
		expect(results.filter((r) => !r.ok && r.reason === "rooms-sold-out")).toHaveLength(5);
		expect(await env.DB.prepare("SELECT SUM(has_room) AS n FROM registrations").first("n")).toBe(3);
	});

	it("allows a room until the last moment before the Room Cut-off and refuses one from the Room Cut-off on", async () => {
		expect((await createHold(env.DB, input(), CUTOFF - 1)).ok).toBe(true);

		expect(await createHold(env.DB, input({ phone: "0803 000 0330" }), CUTOFF)).toEqual({ ok: false, reason: "rooms-closed" });
		expect(await count()).toBe(1);
		expect((await createHold(env.DB, input({ room: false }), CUTOFF)).ok).toBe(true);
	});

	it("does not offer rooms while the room price or the Room Block is unknown, or the block is empty", async () => {
		for (const unknown of [
			{ price: null, block: 3, cutoff: CUTOFF },
			{ price: 5000000, block: null, cutoff: CUTOFF },
			{ price: 5000000, block: 0, cutoff: CUTOFF },
		]) {
			await rooms(unknown);
			expect(await createHold(env.DB, input(), NOW)).toEqual({ ok: false, reason: "rooms-closed" });
		}
		expect(await count()).toBe(0);
	});

	it("offers rooms with no Room Cut-off set yet", async () => {
		await rooms({ price: 5000000, block: 3, cutoff: null });

		expect((await createHold(env.DB, input(), NOW)).ok).toBe(true);
	});

	it("says Sold Out, not Rooms Sold Out, when no Place is left either", async () => {
		await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();
		await createHold(env.DB, input({ room: false }), NOW);

		expect(await createHold(env.DB, input(), NOW)).toEqual({ ok: false, reason: "sold-out" });
	});

	it("charges only the Ticket price without a room", async () => {
		const result = await createHold(env.DB, input({ room: false }), NOW);

		expect(result).toMatchObject({ ok: true, amountKobo: 6000000 });
		expect(await env.DB.prepare("SELECT has_room FROM registrations").first("has_room")).toBe(0);
	});
});
