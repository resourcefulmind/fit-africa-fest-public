import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { createHold } from "../../src/lib/online/hold";
import { roomAvailability } from "../../src/lib/rooms/rooms";
import { roomSettingsForm, saveRoomSettings } from "../../src/lib/rooms/settings";
import { getSettings } from "../../src/lib/settings";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let admin: StaffMember;
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("UPDATE settings SET room_price_kobo = NULL, room_block = NULL, room_cutoff_at = NULL WHERE id = 1"),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "room-settings-admin@example.test", name: "Rooms Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "room-settings-rep@example.test", name: "Rooms Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "room-settings-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "room-settings-rep@example.test"))!;
	}
});

const form = { roomPrice: "50,000", roomBlock: "20", lastRoomDay: "2026-11-20" };

const hold = (phone: string) =>
	createHold(env.DB, { name: "Held Room", phone, email: "held-room@example.test", mailingList: false, plusOne: null, room: true }, NOW);

describe("saveRoomSettings", () => {
	it("stores the room price in kobo, the Room Block, and the Room Cut-off as the first moment after the last day in Lagos", async () => {
		expect(await saveRoomSettings(env.DB, form, admin, NOW)).toEqual({
			ok: true,
			changed: ["roomPrice", "roomBlock", "lastRoomDay"],
		});

		expect(await getSettings(env.DB)).toMatchObject({
			roomPriceKobo: 5000000,
			roomBlock: 20,
			roomCutoffAt: Date.parse("2026-11-21T00:00:00+01:00"),
		});
		expect(roomSettingsForm(await getSettings(env.DB))).toEqual({ roomPrice: "50000", roomBlock: "20", lastRoomDay: "2026-11-20" });
		expect(await roomAvailability(env.DB, NOW)).toEqual({
			state: "open",
			priceKobo: 5000000,
			left: 20,
			cutoffAt: Date.parse("2026-11-21T00:00:00+01:00"),
		});
	});

	it("logs each changed room setting for the Admin, and nothing when nothing changed", async () => {
		await saveRoomSettings(env.DB, form, admin, NOW);
		expect(await saveRoomSettings(env.DB, form, admin, NOW + 1)).toEqual({ ok: true, changed: [] });

		const entries = (await listAudit(env.DB, { limit: 10 })).map(({ actorId, action, subjectId, detail }) => ({ actorId, action, subjectId, detail }));
		expect(entries).toEqual([
			{ actorId: admin.id, action: "settings.changed", subjectId: "room_cutoff_at", detail: { lastDayFrom: null, lastDayTo: "2026-11-20" } },
			{ actorId: admin.id, action: "settings.changed", subjectId: "room_block", detail: { from: null, to: 20 } },
			{ actorId: admin.id, action: "settings.changed", subjectId: "room_price_kobo", detail: { fromKobo: null, toKobo: 5000000 } },
		]);
	});

	it("keeps each setting unknown when left blank, so rooms are not offered", async () => {
		await saveRoomSettings(env.DB, form, admin, NOW);

		expect(await saveRoomSettings(env.DB, { roomPrice: " ", roomBlock: "", lastRoomDay: "" }, admin, NOW)).toMatchObject({ ok: true });
		expect(await getSettings(env.DB)).toMatchObject({ roomPriceKobo: null, roomBlock: null, roomCutoffAt: null });
		expect(await roomAvailability(env.DB, NOW)).toEqual({ state: "not-offered" });
	});

	it("names every field it cannot read and writes nothing", async () => {
		expect(await saveRoomSettings(env.DB, { roomPrice: "0", roomBlock: "2.5", lastRoomDay: "2026-02-30" }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["roomPrice", "roomBlock", "lastRoomDay"],
		});
		expect(await getSettings(env.DB)).toMatchObject({ roomPriceKobo: null, roomBlock: null, roomCutoffAt: null });
	});

	it("refuses a Room Block smaller than the rooms already paid for or held", async () => {
		await saveRoomSettings(env.DB, form, admin, NOW);
		await hold("0803 000 0700");
		await hold("0803 000 0701");

		expect(await saveRoomSettings(env.DB, { ...form, roomBlock: "1" }, admin, NOW)).toEqual({
			ok: false,
			reason: "rooms-below-taken",
			roomsTaken: 2,
		});
		expect(await saveRoomSettings(env.DB, { ...form, roomBlock: "" }, admin, NOW)).toMatchObject({ reason: "rooms-below-taken" });
		expect(await saveRoomSettings(env.DB, { ...form, roomBlock: "2" }, admin, NOW)).toMatchObject({ ok: true });
		expect(await roomAvailability(env.DB, NOW)).toMatchObject({ state: "sold-out" });
	});

	it("refuses anyone but an active Admin", async () => {
		expect(await saveRoomSettings(env.DB, form, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await getSettings(env.DB)).toMatchObject({ roomPriceKobo: null });
	});
});
