import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { syncCheckIns } from "../../src/lib/door/checkins";
import { EXPECTED_SQL, firstPages, holderMatches, listPeople, peopleCsv, type ExpectedCounts, type Holder } from "../../src/lib/admin/people";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { createSweatPass, type SweatPassInput } from "../../src/lib/sweat/passes";
import { paidSquad, squadForm } from "./squad-helpers";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:05:00+01:00");
let rep: StaffMember;
let squadId: string;
let n = 0;

const pass = async (overrides: Partial<SweatPassInput>) => {
	const result = await createSweatPass(
		env.DB,
		{ name: "", phone: "0803 400 0061", email: `people-${++n}@example.test`, forMinor: false, mailingList: false, ...overrides },
		NOW,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result.code;
};

const sale = (overrides: Partial<SaleInput>): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId: rep.id,
	name: "",
	phone: "0803 000 0061",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

beforeAll(async () => {
	await addStaff(env.DB, { email: "people-rep@example.test", name: "People Rep", role: "rep" }, NOW);
	rep = (await findActiveStaff(env.DB, "people-rep@example.test"))!;
	await recordAssistedSale(env.DB, sale({ name: "Bola Guest", plusOne: { name: "Ade Plus", phone: "0803 000 0062", email: "" } }), NOW);
	await pass({ name: "Amaka Sweat", phone: "0803 400 0061" });
	// A parent's or guardian's sign-up for a child, under the guardian's phone and email.
	await pass({ name: "Tolu Child", phone: "0803 400 0062", forMinor: true });
	({ squadId } = await paidSquad(env.DB, squadForm("Yaba Runners", "Zara Lead"), NOW));
	// A Hold still waiting to pay, and one that expired, each with a Ticket row: neither is paid, so neither holds a Ticket.
	for (const [status, name, code] of [
		["held", "Held Guest", "HELDHELDHELDHELDHELDHELD22"],
		["expired", "Expired Guest", "EXPIREDEXPIREDEXPIREDEXPIR"],
	]) {
		const id = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, amount_due, hold_expires_at, created_at)
				 VALUES (?1, ?2, 'online', ?3, '2348030000069', 5000000, ?4, ?4)`,
			).bind(id, status, name, NOW + 1_800_000),
			env.DB.prepare(`INSERT INTO tickets (id, registration_id, kind, name, code, created_at) VALUES (?1, ?2, 'guest', ?3, ?4, ?5)`).bind(
				crypto.randomUUID(),
				id,
				name,
				code,
				NOW,
			),
		]);
	}
});

describe("the Holders", () => {
	it("include every Ticket of a paid Registration, Plus-Ones under their Guest and Squad members as Guests of their Squad", async () => {
		const tickets = (await listPeople(env.DB)).filter((h) => h.kind !== "sweat");
		const squad = { id: squadId, name: "Yaba Runners" };

		expect(tickets.map((h) => [h.kind, h.name, h.guestName, h.squad])).toEqual([
			["guest", "Bisi Two", "Bisi Two", squad],
			["guest", "Bola Guest", "Bola Guest", null],
			["plus_one", "Ade Plus", "Bola Guest", null],
			["guest", "Chidi Three", "Chidi Three", squad],
			["guest", "Dayo Four", "Dayo Four", squad],
			["guest", "Efe Five", "Efe Five", squad],
			["guest", "Zara Lead", "Zara Lead", squad],
		]);
	});

	it("include every Sweat Pass not upgraded, sorted by name among the Tickets, with a minor's marked", async () => {
		const people = await listPeople(env.DB);

		expect(people.map((h) => [h.kind, h.name, h.minor])).toEqual([
			["sweat", "Amaka Sweat", false],
			["guest", "Bisi Two", false],
			["guest", "Bola Guest", false],
			["plus_one", "Ade Plus", false],
			["guest", "Chidi Three", false],
			["guest", "Dayo Four", false],
			["guest", "Efe Five", false],
			["sweat", "Tolu Child", true],
			["guest", "Zara Lead", false],
		]);
	});

	it("count a person who Upgraded once, on their Ticket, marked as having held a Sweat Pass", async () => {
		await pass({ name: "Kemi Upgrade", phone: "0803 400 0063" });
		const sold = await recordAssistedSale(env.DB, sale({ name: "Kemi Upgrade", phone: "0803 400 0063" }), NOW);
		if (!sold.ok) throw new Error("setup: sale");

		const kemi = (await listPeople(env.DB)).filter((h) => h.name === "Kemi Upgrade");

		expect(kemi.map((h) => [h.kind, h.registrationId, h.wasSweatPass])).toEqual([["guest", sold.registrationId, true]]);
	});

	it("count a Sweat Pass again once the Ticket that replaced it is cancelled, as the Door does", async () => {
		await addStaff(env.DB, { email: "people-admin@example.test", name: "People Admin", role: "admin" }, NOW);
		const admin = (await findActiveStaff(env.DB, "people-admin@example.test"))!;
		await pass({ name: "Femi Cancel", phone: "0803 400 0064" });
		const sold = await recordAssistedSale(env.DB, sale({ name: "Femi Cancel", phone: "0803 400 0064" }), NOW);
		if (!sold.ok) throw new Error("setup: sale");
		await cancelRegistration(env.DB, sold.registrationId, { note: "Asked on WhatsApp", confirmed: true }, admin, NOW + 60_000);

		const femi = (await listPeople(env.DB)).filter((h) => h.name === "Femi Cancel");

		expect(femi.map((h) => [h.kind, h.wasSweatPass])).toEqual([["sweat", false]]);
	});

	it("are counted by the dashboard's Expected query exactly as the list holds them", async () => {
		const people = await listPeople(env.DB);

		// Bola, Ade, the five of Yaba Runners and Kemi (Femi's Ticket was cancelled); Amaka, Tolu and Femi's pass.
		// Nobody has a Check-in yet, so nobody has Arrived.
		expect(await env.DB.prepare(EXPECTED_SQL).first<ExpectedCounts>()).toEqual({
			tickets: 8,
			passes: 3,
			ticketsArrivedSweat: 0,
			ticketsArrivedRave: 0,
			passesArrivedSweat: 0,
		});
		expect(people.filter((h) => h.kind !== "sweat")).toHaveLength(8);
		expect(people.filter((h) => h.kind === "sweat")).toHaveLength(3);
	});
});

// Saturday 5 December 2026, by the clock in Lagos.
const onTheDay = (time: string) => Date.parse(`2026-12-05T${time}:00+01:00`);
const PHONE_A = "door-phone-a";
const PHONE_B = "door-phone-b";

describe("who Arrived", () => {
	it("is each Holder's Check-in time to each half of the day, a later one on another phone being a Conflict that changes nothing", async () => {
		await addStaff(env.DB, { email: "people-door@example.test", name: "People Door", role: "door" }, NOW);
		const door = (await findActiveStaff(env.DB, "people-door@example.test"))!;
		const nike = await pass({ name: "Nike Morning", phone: "0803 400 0071" });
		const sold = await recordAssistedSale(env.DB, sale({ name: "Ola Night", phone: "0803 000 0071" }), NOW);
		if (!sold.ok) throw new Error("setup: sale");
		// Nike's pass was a Check-in in the morning, then again later on another phone: a Conflict, not a second arrival.
		await syncCheckIns(env.DB, door, PHONE_A, [{ part: "sweat", code: nike, at: onTheDay("07:05") }], onTheDay("07:06"));
		await syncCheckIns(env.DB, door, PHONE_B, [{ part: "sweat", code: nike, at: onTheDay("07:30") }], onTheDay("07:31"));
		await syncCheckIns(env.DB, door, PHONE_A, [{ part: "sweat", code: sold.ticketCode, at: onTheDay("08:10") }], onTheDay("08:11"));
		await syncCheckIns(env.DB, door, PHONE_A, [{ part: "rave", code: sold.ticketCode, at: onTheDay("20:45") }], onTheDay("20:46"));

		const people = await listPeople(env.DB);
		const arrived = (name: string) => people.filter((h) => h.name === name).map((h) => [h.arrivedSweatAt, h.arrivedRaveAt]);

		expect(arrived("Nike Morning")).toEqual([[onTheDay("07:05"), null]]);
		expect(arrived("Ola Night")).toEqual([[onTheDay("08:10"), onTheDay("20:45")]]);
		expect(arrived("Bola Guest")).toEqual([[null, null]]);
	});

	it("of a person who Upgraded is the earlier morning Check-in, their Sweat Pass's or their Ticket's, on the Ticket's one row", async () => {
		const door = (await findActiveStaff(env.DB, "people-door@example.test"))!;
		const lola = await pass({ name: "Lola Upgrade", phone: "0803 400 0072" });
		const sold = await recordAssistedSale(env.DB, sale({ name: "Lola Upgrade", phone: "0803 400 0072" }), NOW);
		if (!sold.ok) throw new Error("setup: sale");
		// In at 06:50 on her Free Workout Pass, then a Check-in of her Ticket at 09:00 on another phone.
		await syncCheckIns(env.DB, door, PHONE_A, [{ part: "sweat", code: lola, at: onTheDay("06:50") }], onTheDay("06:51"));
		await syncCheckIns(env.DB, door, PHONE_B, [{ part: "sweat", code: sold.ticketCode, at: onTheDay("09:00") }], onTheDay("09:01"));

		const rows = (await listPeople(env.DB)).filter((h) => h.name === "Lola Upgrade");

		expect(rows.map((h) => [h.kind, h.wasSweatPass, h.arrivedSweatAt, h.arrivedRaveAt])).toEqual([["guest", true, onTheDay("06:50"), null]]);

		// The other way round: Remi's Ticket in at 06:30, his old pass at 07:15.
		const remi = await pass({ name: "Remi Upgrade", phone: "0803 400 0073" });
		const remiSold = await recordAssistedSale(env.DB, sale({ name: "Remi Upgrade", phone: "0803 400 0073" }), NOW);
		if (!remiSold.ok) throw new Error("setup: sale");
		await syncCheckIns(env.DB, door, PHONE_A, [{ part: "sweat", code: remiSold.ticketCode, at: onTheDay("06:30") }], onTheDay("06:31"));
		await syncCheckIns(env.DB, door, PHONE_B, [{ part: "sweat", code: remi, at: onTheDay("07:15") }], onTheDay("07:16"));

		const remiRows = (await listPeople(env.DB)).filter((h) => h.name === "Remi Upgrade");

		expect(remiRows.map((h) => [h.kind, h.arrivedSweatAt])).toEqual([["guest", onTheDay("06:30")]]);
	});

	it("is counted by the dashboard's Expected query per half exactly as the list holds it", async () => {
		const people = await listPeople(env.DB);
		const tickets = people.filter((h) => h.kind !== "sweat");

		// Ola, Lola and Remi in the morning on a Ticket, Ola at night; Nike in the morning on a Free Workout Pass, once despite the Conflict.
		expect(await env.DB.prepare(EXPECTED_SQL).first<ExpectedCounts>()).toEqual({
			tickets: 11,
			passes: 4,
			ticketsArrivedSweat: 3,
			ticketsArrivedRave: 1,
			passesArrivedSweat: 1,
		});
		expect(tickets.filter((h) => h.arrivedSweatAt !== null)).toHaveLength(3);
		expect(tickets.filter((h) => h.arrivedRaveAt !== null)).toHaveLength(1);
		expect(people.filter((h) => h.kind === "sweat" && h.arrivedSweatAt !== null)).toHaveLength(1);
	});
});

describe("the People CSV", () => {
	it("has every Holder with their Type, contact and answers, as text a spreadsheet will not run", async () => {
		await pass({ name: "@Tunde Sweat", phone: "0803 400 0065", mailingList: true });
		await pass({ name: '=HYPERLINK("https://example.test","Wale")', phone: "0803 400 0066" });

		const csv = await peopleCsv(env.DB);
		const [header, ...rows] = csv.replace(/^\uFEFF/, "").split("\r\n");
		const row = (name: string) => rows.find((r) => r.startsWith(`"${name}"`) || r.startsWith(`"'${name}"`));

		expect(csv.startsWith("\uFEFF")).toBe(true);
		expect(rows.at(-1)).toBe("");
		expect(header).toBe('"Name","Type","Under 18","Squad","Registered by","Phone","Email","Mailing List","Was a Free Workout Pass","Morning Workout check-in (Lagos time)","The Rave check-in (Lagos time)"');
		expect(row("@Tunde Sweat")).toMatch(/^"'@Tunde Sweat","Free Workout Pass","No","","","0803 400 0065","people-\d+@example.test","Yes","No","",""$/);
		expect(rows.find((r) => r.includes("HYPERLINK"))).toMatch(/^"'=HYPERLINK\(""https:\/\/example\.test"",""Wale""\)","Free Workout Pass",/);
		expect(row("Tolu Child")).toMatch(/^"Tolu Child","Free Workout Pass","Yes","","","0803 400 0062","people-\d+@example.test","No","No","",""$/);
		expect(row("Ade Plus")).toBe('"Ade Plus","Plus-One","No","","Bola Guest","0803 000 0062","","No","No","",""');
		expect(row("Kemi Upgrade")).toBe('"Kemi Upgrade","Guest","No","","Kemi Upgrade","0803 400 0063","","No","Yes","",""');
		expect(row("Zara Lead")).toMatch(/^"Zara Lead","Guest","No","Yaba Runners","Zara Lead","0803 500 \d{4}","lead-\d+@example.test","No","No","",""$/);
		expect(row("Ola Night")).toBe('"Ola Night","Guest","No","","Ola Night","0803 000 0071","","No","No","5 Dec 2026, 08:10","5 Dec 2026, 20:45"');
		expect(row("Lola Upgrade")).toBe('"Lola Upgrade","Guest","No","","Lola Upgrade","0803 400 0072","","No","Yes","5 Dec 2026, 06:50",""');
		expect(row("Nike Morning")).toMatch(/^"Nike Morning","Free Workout Pass",.*,"5 Dec 2026, 07:05",""$/);
		// Seventeen Holders and the empty line after the last CRLF.
		expect(rows).toHaveLength(18);
	});
});

describe("the People page", () => {
	const rows = Array.from({ length: 250 }, (_, i) => i);

	it("lists 100 Holders at a time, each Show more adding the next 100, so the page stays inside the free plan's CPU time", () => {
		expect(firstPages(rows, null)).toMatchObject({ shown: 100, next: 200 });
		expect(firstPages(rows, "200")).toMatchObject({ shown: 200, next: 300 });
		expect(firstPages(rows, "300")).toMatchObject({ shown: 250, next: null });
		expect(firstPages(rows, null).rows).toEqual(rows.slice(0, 100));
	});

	it("reads a hand-typed or broken count as whole pages, never fewer than one", () => {
		expect(firstPages(rows, "150")).toMatchObject({ shown: 200, next: 300 });
		expect(firstPages(rows, "abc")).toMatchObject({ shown: 100, next: 200 });
		expect(firstPages(rows, "-5")).toMatchObject({ shown: 100, next: 200 });
		expect(firstPages(rows.slice(0, 40), null)).toMatchObject({ shown: 40, next: null });
	});
});

describe("Find someone", () => {
	const ade = {
		kind: "plus_one",
		name: "Ade Plus",
		guestName: "Bola Guest",
		phone: "2348031234567",
	} as Holder;

	it("finds a Holder by any part of their name, or a Plus-One by their Guest's", () => {
		expect(holderMatches(ade, "ade")).toBe(true);
		expect(holderMatches(ade, "BOLA")).toBe(true);
		expect(holderMatches(ade, "Chidi")).toBe(false);
		expect(holderMatches(ade, "")).toBe(true);
	});

	it("finds a phone by its last 4 digits or typed whole in any form staff paste it", () => {
		expect(holderMatches(ade, "4567")).toBe(true);
		expect(holderMatches(ade, "0803 123 4567")).toBe(true);
		expect(holderMatches(ade, "08031234567")).toBe(true);
		expect(holderMatches(ade, "+234 803 123 4567")).toBe(true);
		expect(holderMatches(ade, "567")).toBe(false);
		expect(holderMatches(ade, "0803 999 4567")).toBe(false);
		expect(holderMatches(ade, "0803 123")).toBe(true);
		// A local 0 stands for 234 only at the start of the number, so these last 4 digits don't match a 234 inside it.
		expect(holderMatches({ ...ade, phone: "2348035550209" }, "0952")).toBe(false);
		// A foreign number found by the digits staff type, though they read as a Nigerian number.
		expect(holderMatches({ ...ade, phone: "18031234567" }, "803 123 4567")).toBe(true);
	});
});
