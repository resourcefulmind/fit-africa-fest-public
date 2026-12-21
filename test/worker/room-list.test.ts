import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { createHold } from "../../src/lib/online/hold";
import { roomListCsv } from "../../src/lib/rooms/room-list";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("UPDATE settings SET room_price_kobo = 5000000, room_block = 10, room_cutoff_at = NULL WHERE id = 1"),
	]);
	if (rep === undefined) {
		await addStaff(env.DB, { email: "room-list-rep@example.test", name: "Room List Rep", role: "rep" }, NOW);
		rep = (await findActiveStaff(env.DB, "room-list-rep@example.test"))!;
	}
});

const sell = async (overrides: Partial<SaleInput>) => {
	const result = await recordAssistedSale(
		env.DB,
		{ saleId: crypto.randomUUID(), repId: rep.id, name: "Guest", phone: "0803 000 0900", email: "", payment: "cash", note: "", mailingList: false, room: true, ...overrides },
		NOW,
	);
	if (!result.ok) throw new Error(result.reason);
};

const lines = async () => (await roomListCsv(env.DB)).replace(/^﻿/, "").split("\r\n");

describe("the room list for the hotel", () => {
	it("lists each paid room once by Guest name, with the Guest's phone, the Plus-One and the night", async () => {
		await sell({ name: "Zainab Room", phone: "0803 000 0901", plusOne: { name: "Yusuf Plus", phone: "0803 000 0902", email: "" } });
		await sell({ name: "Ada Room", phone: "+44 7700 900123" });
		await sell({ name: "No Room Guest", phone: "0803 000 0903", room: false });
		// Held but unpaid: not the hotel's business yet.
		await createHold(
			env.DB,
			{ name: "Held Room", phone: "0803 000 0904", email: "held@example.test", mailingList: false, plusOne: null, room: true },
			NOW,
		);

		expect(await lines()).toEqual([
			'"Guest","Guest phone","Plus-One","Night of","Nights"',
			'"Ada Room","\'+447700900123","","Saturday 5 December 2026","1"',
			'"Zainab Room","0803 000 0901","Yusuf Plus","Saturday 5 December 2026","1"',
			"",
		]);
	});

	it("starts with a byte-order mark so a spreadsheet reads accents", async () => {
		expect((await roomListCsv(env.DB)).startsWith("﻿")).toBe(true);
	});

	it("keeps a name that looks like a formula as text", async () => {
		await sell({ name: "=HYPERLINK(\"http://x.test\")", plusOne: { name: "@SUM(A1)", phone: "0803 000 0905", email: "" } });

		expect((await lines())[1]).toBe('"\'=HYPERLINK(""http://x.test"")","0803 000 0900","\'@SUM(A1)","Saturday 5 December 2026","1"');
	});
});
