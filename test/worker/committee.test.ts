import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { committeeMembers, issueCommitteeGuests, type CommitteeInput } from "../../src/lib/committee/issue";
import { addPlusOne } from "../../src/lib/admin/changes";
import { addRoom } from "../../src/lib/rooms/changes";
import { recordRoomSale } from "../../src/lib/rooms/later";
import { guestListCsv } from "../../src/lib/admin/guest-list";
import { listPeople, peopleCsv } from "../../src/lib/admin/people";
import { repBalance } from "../../src/lib/handovers";
import { repSales } from "../../src/lib/sales/rep-sales";
import { placesLeft } from "../../src/lib/sales/places";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { paidByWords, saleSummary } from "../../src/lib/sales/sale-words";
import { committeeMessage } from "../../src/lib/sales/whatsapp";
import { createSweatPass, sweatPassByCode } from "../../src/lib/sweat/passes";

const NOW = Date.parse("2026-12-03T14:00:00+01:00");
let n = 0;

async function newAdmin() {
	const email = `committee-admin-${++n}@example.test`;
	await addStaff(env.DB, { email, name: "Ada Admin", role: "admin" }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

const issue = (adminId: number, overrides: Partial<CommitteeInput> = {}): CommitteeInput => ({
	issueId: crypto.randomUUID(),
	adminId,
	memberName: "Ada",
	memberPhone: "0803 555 0201",
	memberEmail: "ada@example.test",
	guests: 5,
	...overrides,
});

describe("issuing Committee Guests", () => {
	it("issues one Guest Ticket per guest, named after the member and numbered, on the member's phone and email", async () => {
		const admin = await newAdmin();

		const result = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "  Ada ", memberEmail: "Ada@Example.test" }), NOW);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.tickets.map((t) => t.name)).toEqual(["Ada's Guest 1", "Ada's Guest 2", "Ada's Guest 3", "Ada's Guest 4", "Ada's Guest 5"]);
		const first = await ticketByCode(env.DB, result.tickets[0].code);
		expect(first).toMatchObject({ kind: "guest", name: "Ada's Guest 1", paidWithCode: null, squad: null, room: false });
		const { phone, email } = (await env.DB.prepare("SELECT phone, email FROM tickets WHERE code = ?1").bind(result.tickets[4].code).first<{ phone: string; email: string }>())!;
		expect([phone, email]).toEqual(["2348035550201", "ada@example.test"]);
	});

	it("charges nothing and owes nothing, but takes a Place for each guest", async () => {
		const admin = await newAdmin();
		const before = await placesLeft(env.DB, NOW);

		const result = await issueCommitteeGuests(env.DB, issue(admin.id, { guests: 3, memberName: "Bimpe", memberPhone: "0803 555 0202" }), NOW);

		expect(result.ok).toBe(true);
		expect(await repBalance(env.DB, admin.id)).toBe(0);
		expect(await placesLeft(env.DB, NOW)).toBe(before - 3);
	});

	it("issues none when fewer Places are free than guests asked for, and says how many are free", async () => {
		const admin = await newAdmin();
		const left = await placesLeft(env.DB, NOW);
		const { capacity } = (await env.DB.prepare("SELECT capacity FROM settings WHERE id = 1").first<{ capacity: number }>())!;
		await env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity - left + 2).run();
		try {
			const result = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Full House", memberPhone: "0803 555 0101" }), NOW);
			expect(result).toEqual({ ok: false, reason: "sold-out", placesLeft: 2 });
			expect(await placesLeft(env.DB, NOW)).toBe(2);
		} finally {
			await env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity).run();
		}
	});

	it("issues once when the same form is sent twice, and returns the same Tickets", async () => {
		const admin = await newAdmin();
		const input = issue(admin.id, { memberName: "Double Press", memberPhone: "0803 555 0102", guests: 2 });

		const first = await issueCommitteeGuests(env.DB, input, NOW);
		const second = await issueCommitteeGuests(env.DB, input, NOW + 1500);

		expect(first.ok).toBe(true);
		expect(second).toEqual(first);
		const again = await issueCommitteeGuests(env.DB, { ...input, issueId: crypto.randomUUID(), guests: 1 }, NOW + 3000);
		expect(again.ok && again.tickets.map((t) => t.name)).toEqual(["Double Press's Guest 3"]);
	});

	it("carries the numbering on for the same member, and starts again for another member", async () => {
		const admin = await newAdmin();
		await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Chidi", memberPhone: "0803 555 0203", guests: 5 }), NOW);

		const more = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "chidi", memberPhone: "+234 803 555 0203", guests: 2 }), NOW);
		const other = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Dayo", memberPhone: "0803 555 0204", guests: 1 }), NOW);

		expect(more.ok && more.tickets.map((t) => t.name)).toEqual(["chidi's Guest 6", "chidi's Guest 7"]);
		expect(other.ok && other.tickets.map((t) => t.name)).toEqual(["Dayo's Guest 1"]);
	});

	it("leaves the member's own Free Workout Pass active", async () => {
		const admin = await newAdmin();
		const pass = await createSweatPass(
			env.DB,
			{ name: "Efe Sweat", phone: "0803 555 0205", email: "efe-sweat@example.test", forMinor: false, mailingList: false },
			NOW - 60_000,
		);
		expect(pass.ok).toBe(true);
		if (!pass.ok) return;

		await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Efe", memberPhone: "0803 555 0205" }), NOW);

		expect((await sweatPassByCode(env.DB, pass.code))?.status).toBe("active");
	});

	it("refuses a missing name, an unusable phone or email, or a number of guests outside 1 to 10, naming each field", async () => {
		const admin = await newAdmin();
		const cases: [Partial<CommitteeInput>, string[]][] = [
			[{ memberName: "  " }, ["memberName"]],
			[{ memberPhone: "call me" }, ["memberPhone"]],
			[{ memberEmail: "not-an-email" }, ["memberEmail"]],
			[{ guests: 0 }, ["guests"]],
			[{ guests: 11 }, ["guests"]],
			[{ guests: 2.5 }, ["guests"]],
			[{ issueId: "x" }, ["issueId"]],
		];
		for (const [overrides, fields] of cases) {
			expect(await issueCommitteeGuests(env.DB, issue(admin.id, { memberPhone: "0803 555 0199", ...overrides }), NOW)).toEqual({ ok: false, reason: "invalid", fields });
		}
		const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM committee_issues WHERE member_phone = '2348035550199'").first<{ n: number }>())!;
		expect(n).toBe(0);
	});

	it("emails each Ticket to the member on its own", async () => {
		const admin = await newAdmin();
		const result = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Femi", memberPhone: "0803 555 0206", memberEmail: "femi@example.test", guests: 2 }), NOW);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		const { results } = await env.DB.prepare(
			`SELECT t.name FROM outbox o JOIN tickets t ON t.id = o.ticket_id WHERE o.channel = 'email' AND t.email = 'femi@example.test' ORDER BY t.name`,
		).all<{ name: string }>();
		expect(results.map((r) => r.name)).toEqual(["Femi's Guest 1", "Femi's Guest 2"]);
	});

	it("shows each as a Committee Guest of the member on People, both CSVs, and never as the Admin's sale", async () => {
		const admin = await newAdmin();
		await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Gbenga", memberPhone: "0803 555 0207", guests: 1 }), NOW);

		const holder = (await listPeople(env.DB)).find((h) => h.name === "Gbenga's Guest 1");
		expect(holder).toMatchObject({ kind: "guest", committee: "Gbenga", squad: null });
		const people = (await peopleCsv(env.DB)).split("\r\n").find((line) => line.startsWith('"Gbenga\'s Guest 1"'));
		expect(people).toContain('"Committee Guest","No","","Gbenga"');
		const guests = (await guestListCsv(env.DB)).split("\r\n").find((line) => line.startsWith('"Gbenga\'s Guest 1"'));
		expect(guests).toContain('"Committee Guest","Gbenga",""');
		expect(guests).toContain('"Committee Guest of Gbenga"');
		expect(await repSales(env.DB, admin.id)).toEqual([]);
	});

	it("lists each member once, with every guest's Ticket in number order and the member's phone and email", async () => {
		const admin = await newAdmin();
		await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Opeyemi", memberPhone: "0803 555 0208", memberEmail: "ope@example.test", guests: 2 }), NOW);
		await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Opeyemi", memberPhone: "0803 555 0208", memberEmail: "ope@example.test", guests: 1 }), NOW + 1);

		const member = (await committeeMembers(env.DB)).find((m) => m.name === "Opeyemi");
		expect(member).toMatchObject({ name: "Opeyemi", phone: "2348035550208", email: "ope@example.test" });
		expect(member?.tickets.map((t) => t.name)).toEqual(["Opeyemi's Guest 1", "Opeyemi's Guest 2", "Opeyemi's Guest 3"]);
		expect(member?.tickets[0].code).toMatch(/^[A-Z2-7]{26}$/);
	});

	it("writes the member one WhatsApp message with every guest's link, numbered, the links last", () => {
		const text = committeeMessage("Ada Okon", ["https://fitafricafest.com/t/AAA", "https://fitafricafest.com/t/BBB"]);

		expect(text).toMatch(/^Hi Ada, here are your 2 guest tickets for Fit Africa Fest on Saturday 5 December at /);
		expect(text).toContain("Send each guest one link.");
		expect(text.endsWith("\n1. https://fitafricafest.com/t/AAA\n2. https://fitafricafest.com/t/BBB")).toBe(true);
		expect(committeeMessage("Chidi", ["https://fitafricafest.com/t/CCC"])).toContain("here is your 1 guest ticket for");
	});

	it("refuses a Plus-One for a Committee Guest, which would be a second free Place", async () => {
		const admin = await newAdmin();
		await env.DB.prepare("UPDATE settings SET change_deadline_at = ?1 WHERE id = 1").bind(NOW + 86_400_000).run();
		const issued = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Plus Try", memberPhone: "0803 555 0103", guests: 1 }), NOW);
		if (!issued.ok) throw new Error("setup");

		const result = await addPlusOne(env.DB, issued.tickets[0].registrationId, { name: "Extra Person", phone: "0803 555 0104", email: "" }, admin, NOW);

		expect(result).toEqual({ ok: false, reason: "committee" });
	});

	it("refuses a room for a Committee Guest, whether added by an Admin or sold for cash", async () => {
		const admin = await newAdmin();
		await env.DB.prepare("UPDATE settings SET room_price_kobo = 5000000, room_block = 50, room_cutoff_at = ?1 WHERE id = 1").bind(NOW + 86_400_000).run();
		const issued = await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Room Try", memberPhone: "0803 555 0105", guests: 2 }), NOW);
		if (!issued.ok) throw new Error("setup");

		expect((await addRoom(env.DB, issued.tickets[0].registrationId, admin, NOW)).ok).toBe(false);
		expect((await recordRoomSale(env.DB, issued.tickets[1].registrationId, { payment: "cash", note: "" }, admin, NOW)).ok).toBe(false);
		expect(await repBalance(env.DB, admin.id)).toBe(0);
	});

	it("describes a Committee Guest on the Sale page as issued free, never as cash", () => {
		const sale = { channel: "assisted" as const, payment: "cash" as const, amountKobo: 0, paidAt: null, committee: "Ada" };

		expect(paidByWords(sale)).toBe("Nothing: a Committee Guest");
		expect(saleSummary(sale, { justRecorded: false })).toBe("Committee Guest of Ada, issued free.");
	});

	it("queues no WhatsApp per Ticket, since the member gets all their links in one message", async () => {
		const admin = await newAdmin();
		await issueCommitteeGuests(env.DB, issue(admin.id, { memberName: "Quiet", memberPhone: "0803 555 0106", guests: 3 }), NOW);

		const { n } = (await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM outbox o JOIN tickets t ON t.id = o.ticket_id WHERE o.channel = 'whatsapp' AND t.phone = '2348035550106'",
		).first<{ n: number }>())!;
		expect(n).toBe(0);
	});
});
