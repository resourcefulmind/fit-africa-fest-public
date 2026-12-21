import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { repBalance } from "../../src/lib/handovers";
import { addRoom, removeRoom } from "../../src/lib/rooms/changes";
import { roomAvailability } from "../../src/lib/rooms/rooms";
import { recordAssistedSale, saleFor } from "../../src/lib/sales/assisted-sale";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const LAST_MOMENT = Date.parse("2026-11-20T23:59:59.999+01:00");
const CUTOFF = Date.parse("2026-11-21T00:00:00+01:00");
let admin: StaffMember;
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = 6000000,
			        room_price_kobo = 5000000, room_block = 1, room_cutoff_at = ?1 WHERE id = 1`,
		).bind(CUTOFF),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "room-changes-admin@example.test", name: "Room Changes Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "room-changes-rep@example.test", name: "Room Changes Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "room-changes-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "room-changes-rep@example.test"))!;
	}
});

async function sold(room = false, phone = "0803 000 0800") {
	const result = await recordAssistedSale(
		env.DB,
		{ saleId: crypto.randomUUID(), repId: rep.id, name: "Room Change Guest", phone, email: "", payment: "cash", note: "", mailingList: false, room },
		NOW,
	);
	if (!result.ok) throw new Error(`sale refused: ${result.reason}`);
	return result.registrationId;
}

const hasRoom = async (id: string) => (await saleFor(env.DB, id, admin))?.room;
const roomEntries = async () =>
	(await listAudit(env.DB, { limit: 20 }))
		.filter((e) => e.action.startsWith("room."))
		.map(({ actorId, action, subject, subjectId }) => ({ actorId, action, subject, subjectId }));

describe("an Admin adding a room", () => {
	it("adds a room to a paid Registration without one, takes it from the Room Block, and logs it", async () => {
		const id = await sold();

		expect(await addRoom(env.DB, id, admin, NOW)).toEqual({ ok: true });
		expect(await hasRoom(id)).toBe(true);
		expect(await roomAvailability(env.DB, NOW)).toMatchObject({ state: "sold-out" });
		expect(await roomEntries()).toEqual([{ actorId: admin.id, action: "room.added", subject: "registration", subjectId: id }]);
	});

	it("does not charge the Rep for a room an Admin adds", async () => {
		const id = await sold();
		await addRoom(env.DB, id, admin, NOW);

		expect(await repBalance(env.DB, rep.id)).toBe(6000000);
	});

	it("refuses when the Room Block is gone, or the Registration already has a room", async () => {
		const withRoom = await sold(true);
		const without = await sold(false, "0803 000 0801");

		expect(await addRoom(env.DB, without, admin, NOW)).toEqual({ ok: false, reason: "rooms-sold-out" });
		expect(await addRoom(env.DB, withRoom, admin, NOW)).toEqual({ ok: false, reason: "has-room" });
		expect(await hasRoom(without)).toBe(false);
		expect(await roomEntries()).toEqual([]);
	});

	it("lets one of two Admins racing for the last room have it", async () => {
		const first = await sold();
		const second = await sold(false, "0803 000 0802");

		const results = await Promise.all([addRoom(env.DB, first, admin, NOW), addRoom(env.DB, second, admin, NOW)]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
	});

	it("allows it until the last moment before the Room Cut-off and refuses it from the Room Cut-off on", async () => {
		const id = await sold();

		expect(await addRoom(env.DB, id, admin, CUTOFF)).toEqual({ ok: false, reason: "closed" });
		expect(await addRoom(env.DB, id, admin, LAST_MOMENT)).toEqual({ ok: true });
	});

	it("refuses a Rep, an unknown Registration, and rooms that are not offered", async () => {
		const id = await sold();

		expect(await addRoom(env.DB, id, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await addRoom(env.DB, crypto.randomUUID(), admin, NOW)).toEqual({ ok: false, reason: "not-found" });
		await env.DB.prepare("UPDATE settings SET room_price_kobo = NULL WHERE id = 1").run();
		expect(await addRoom(env.DB, id, admin, NOW)).toEqual({ ok: false, reason: "closed" });
		expect(await hasRoom(id)).toBe(false);
	});
});

describe("an Admin removing a room", () => {
	it("removes the room, gives it back to the Room Block, keeps the amount paid, and logs it", async () => {
		const id = await sold(true);

		expect(await removeRoom(env.DB, id, admin, NOW)).toEqual({ ok: true });
		expect(await saleFor(env.DB, id, admin)).toMatchObject({ room: false, amountKobo: 11000000 });
		expect(await roomAvailability(env.DB, NOW)).toMatchObject({ state: "open", left: 1 });
		expect(await roomEntries()).toEqual([{ actorId: admin.id, action: "room.removed", subject: "registration", subjectId: id }]);
	});

	it("refuses from the Room Cut-off on, without a room, and for a Rep", async () => {
		const id = await sold(true);
		const without = await sold(false, "0803 000 0803");

		expect(await removeRoom(env.DB, id, admin, CUTOFF)).toEqual({ ok: false, reason: "closed" });
		expect(await removeRoom(env.DB, without, admin, NOW)).toEqual({ ok: false, reason: "no-room" });
		expect(await removeRoom(env.DB, id, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await hasRoom(id)).toBe(true);
		expect(await removeRoom(env.DB, id, admin, LAST_MOMENT)).toEqual({ ok: true });
	});
});
