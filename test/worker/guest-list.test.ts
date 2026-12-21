import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { csvCell, guestListCsv, listGuests } from "../../src/lib/admin/guest-list";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { paidSquad, squadForm } from "./squad-helpers";

// This file owns its D1 (storage is isolated per test file).
const PAID_AT = Date.parse("2026-11-03T14:05:00+01:00");
let rep: StaffMember;
let squadId: string;

const sale = (overrides: Partial<SaleInput>): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId: rep.id,
	name: "",
	phone: "0803 000 0051",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

beforeAll(async () => {
	await addStaff(env.DB, { email: "list-rep@example.test", name: "List Rep", role: "rep" }, PAID_AT);
	rep = (await findActiveStaff(env.DB, "list-rep@example.test"))!;
	await recordAssistedSale(
		env.DB,
		sale({
			name: "Bola Guest",
			email: "bola@example.test",
			mailingList: true,
			plusOne: { name: "Ade Plus", phone: "+44 7700 900123", email: "" },
		}),
		PAID_AT,
	);
	await recordAssistedSale(env.DB, sale({ name: '=HYPERLINK("http://evil.example","Click")', phone: "0803 000 0052" }), PAID_AT);
	// A Squad of five, each on the list as a Guest under the Squad's name.
	// The Lead answers on the Squad form; Bisi, a member, joins on her own Ticket page.
	const form = squadForm("Yaba Runners", "Zara Lead");
	let memberIds: string[];
	({ squadId, memberIds } = await paidSquad(env.DB, { ...form, lead: { ...form.lead, mailingList: true } }, PAID_AT));
	await env.DB.prepare("UPDATE tickets SET mailing_list = 1, mailing_list_at = ?2 WHERE registration_id = ?1").bind(memberIds[1], PAID_AT).run();
	// A Hold that never paid has no Tickets and is not on the list.
	await env.DB.prepare(
		`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, amount_due, hold_expires_at, created_at)
		 VALUES (?1, 'held', 'online', 'Held Guest', '2348030000053', 6000000, ?2, ?2)`,
	)
		.bind(crypto.randomUUID(), PAID_AT + 1_800_000)
		.run();
});

describe("a CSV cell", () => {
	it("is always quoted, with quotes doubled", () => {
		expect(csvCell('Say "hi", then go')).toBe('"Say ""hi"", then go"');
		expect(csvCell("")).toBe('""');
	});

	it("never starts with a character a spreadsheet reads as a formula", () => {
		for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
			expect(csvCell(`${start}SUM(A1:A9)`)).toBe(`"'${start}SUM(A1:A9)"`);
		}
		expect(csvCell("Ọlá Adé-Bọ́lá")).toBe('"Ọlá Adé-Bọ́lá"');
	});
});

describe("the guest list", () => {
	it("has one entry per Ticket on a paid Registration, Plus-Ones under their Guest, each Squad member with their Squad", async () => {
		const guests = await listGuests(env.DB);
		const squad = { id: squadId, name: "Yaba Runners" };

		expect(guests.map((g) => [g.kind, g.name, g.guestName, g.squad])).toEqual([
			["guest", '=HYPERLINK("http://evil.example","Click")', '=HYPERLINK("http://evil.example","Click")', null],
			["guest", "Bisi Two", "Bisi Two", squad],
			["guest", "Bola Guest", "Bola Guest", null],
			["plus_one", "Ade Plus", "Bola Guest", null],
			["guest", "Chidi Three", "Chidi Three", squad],
			["guest", "Dayo Four", "Dayo Four", squad],
			["guest", "Efe Five", "Efe Five", squad],
			["guest", "Zara Lead", "Zara Lead", squad],
		]);
	});

	it("takes a Squad member's Mailing List answer from their own Ticket, and the Squad Lead's from the Registration", async () => {
		const answers = Object.fromEntries((await listGuests(env.DB)).filter((g) => g.squad).map((g) => [g.name, g.mailingList]));

		expect(answers).toEqual({ "Bisi Two": true, "Chidi Three": false, "Dayo Four": false, "Efe Five": false, "Zara Lead": true });
	});

	it("exports as CSV a spreadsheet opens as text, with no formulas", async () => {
		const csv = await guestListCsv(env.DB);
		const [header, ...rows] = csv.replace(/^﻿/, "").split("\r\n");

		expect(csv.startsWith("﻿")).toBe(true);
		expect(header).toBe(
			'"Name","Guest or Plus-One","Registered by","Squad","Phone","Email","Mailing List","Sold (Online or Assisted)","Rep","Paid (Lagos time)"',
		);
		const [, bisi, bola, ade, , , , zara, end] = rows;
		expect([...rows.slice(0, 1), bola, ade, end]).toEqual([
			`"'=HYPERLINK(""http://evil.example"",""Click"")","Guest","'=HYPERLINK(""http://evil.example"",""Click"")","","0803 000 0052","","No","Assisted","List Rep","3 Nov 2026, 14:05"`,
			'"Bola Guest","Guest","Bola Guest","","0803 000 0051","bola@example.test","Yes","Assisted","List Rep","3 Nov 2026, 14:05"',
			// A Plus-One's own Mailing List answer, and an international number kept as text.
			`"Ade Plus","Plus-One","Bola Guest","","'+447700900123","","No","Assisted","List Rep","3 Nov 2026, 14:05"`,
			"",
		]);
		// Each Squad member under the Squad's name; the Lead's email, the others' left empty on the Squad form.
		expect(bisi).toMatch(/^"Bisi Two","Guest","Bisi Two","Yaba Runners","0803 500 \d{4}","","Yes","Online","","3 Nov 2026, 14:05"$/);
		expect(zara).toMatch(/^"Zara Lead","Guest","Zara Lead","Yaba Runners","0803 500 \d{4}","lead-\d+@example.test","Yes","Online","","3 Nov 2026, 14:05"$/);
	});
});
