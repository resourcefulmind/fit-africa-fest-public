import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import type { StaffMember } from "../../src/lib/auth/roles";
import { recordAssistedSale, saleFor, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { placesLeft } from "../../src/lib/sales/places";
import { setPlusOneMailingList } from "../../src/lib/sales/plus-one";
import { ticketByCode } from "../../src/lib/sales/tickets";

// This file owns its D1 (storage is isolated per test file), so it may set a
// small capacity and clear registrations between tests.
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("UPDATE settings SET capacity = 200 WHERE id = 1"),
	]);
	if (rep === undefined) {
		await addStaff(env.DB, { email: "plus-one-rep@example.test", name: "Plus Rep", role: "rep" }, NOW);
		rep = (await findActiveStaff(env.DB, "plus-one-rep@example.test"))!;
	}
});

async function setCapacity(capacity: number) {
	await env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity).run();
}

const plusOne = { name: "Test Plus", phone: "0803 000 0021", email: "" };

const sale = (overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId: rep.id,
	name: "Test Guest",
	phone: "0803 000 0020",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	plusOne,
	...overrides,
});

describe("an Assisted Sale with a Plus-One", () => {
	it("issues the Guest's Ticket and the Plus-One's own Ticket on one Registration, taking two Places", async () => {
		const result = await recordAssistedSale(
			env.DB,
			sale({ plusOne: { name: "  Chidi Test ", phone: "+234 803 000 0022", email: " Chidi@Example.TEST " } }),
			NOW,
		);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.plusOneTicketCode).toMatch(/^[A-Z2-7]{26}$/);
		expect(result.plusOneTicketCode).not.toBe(result.ticketCode);
		expect(await placesLeft(env.DB, NOW)).toBe(198);

		expect(await saleFor(env.DB, result.registrationId, rep)).toMatchObject({
			guestName: "Test Guest",
			ticketCode: result.ticketCode,
			amountKobo: 6000000,
			plusOne: {
				name: "Chidi Test",
				phone: "2348030000022",
				email: "chidi@example.test",
				ticketCode: result.plusOneTicketCode,
			},
		});
		expect(await ticketByCode(env.DB, result.plusOneTicketCode!)).toMatchObject({ kind: "plus_one", name: "Chidi Test" });
		expect(await ticketByCode(env.DB, result.ticketCode)).toMatchObject({ kind: "guest", name: "Test Guest" });
	});
});

describe("the Plus-One's details", () => {
	it("refuses a missing name, an unusable phone or email, naming each Plus-One field and writing nothing", async () => {
		const cases: [SaleInput["plusOne"], string[]][] = [
			[{ ...plusOne, name: "  " }, ["plusOneName"]],
			[{ ...plusOne, name: "x".repeat(101) }, ["plusOneName"]],
			[{ ...plusOne, phone: "" }, ["plusOnePhone"]],
			[{ ...plusOne, phone: "0803 000" }, ["plusOnePhone"]],
			[{ ...plusOne, email: "not-an-email" }, ["plusOneEmail"]],
			[{ name: "", phone: "1", email: "@" }, ["plusOneName", "plusOnePhone", "plusOneEmail"]],
		];

		for (const [p, fields] of cases) {
			const input = sale({ plusOne: p });
			expect(await recordAssistedSale(env.DB, input, NOW), JSON.stringify(p)).toEqual({ ok: false, reason: "invalid", fields });
			expect(await saleFor(env.DB, input.saleId, rep)).toBeNull();
		}
		expect(await recordAssistedSale(env.DB, sale({ name: "", plusOne: { ...plusOne, phone: "" } }), NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["name", "plusOnePhone"],
		});
	});

	it("records one sale with both Tickets when the same form is submitted twice", async () => {
		const input = sale({ name: "Double Tap Guest", plusOne: { ...plusOne, name: "Double Tap Plus" } });

		const first = await recordAssistedSale(env.DB, input, NOW);
		const second = await recordAssistedSale(env.DB, input, NOW + 1500);

		expect(first.ok && first.plusOneTicketCode).toMatch(/^[A-Z2-7]{26}$/);
		expect(second).toEqual(first);
		const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets").first<{ n: number }>())!;
		expect(n).toBe(2);
	});
});

describe("the Plus-One's own Mailing List consent", () => {
	async function consent(code: string) {
		return env.DB.prepare("SELECT mailing_list AS yes, mailing_list_at AS at, mailing_list_source AS source FROM tickets WHERE code = ?1")
			.bind(code)
			.first<{ yes: number; at: number | null; source: string | null }>();
	}

	it("is off until the Plus-One opts in from their Ticket, then records when and where", async () => {
		const result = await recordAssistedSale(env.DB, sale({ mailingList: true }), NOW);
		if (!result.ok) throw new Error("sale refused");
		const code = result.plusOneTicketCode!;
		expect(await ticketByCode(env.DB, code)).toMatchObject({ kind: "plus_one", mailingList: false });

		expect(await setPlusOneMailingList(env.DB, code, true, NOW + 60_000)).toBe("joined");

		expect(await ticketByCode(env.DB, code)).toMatchObject({ mailingList: true });
		expect(await consent(code)).toEqual({ yes: 1, at: NOW + 60_000, source: "ticket_page" });
	});

	it("keeps the first consent time when they opt in again, and clears it when they leave", async () => {
		const result = await recordAssistedSale(env.DB, sale(), NOW);
		if (!result.ok) throw new Error("sale refused");
		const code = result.plusOneTicketCode!;

		await setPlusOneMailingList(env.DB, code, true, NOW + 1);
		expect(await setPlusOneMailingList(env.DB, code, true, NOW + 2)).toBe("joined");
		expect(await consent(code)).toEqual({ yes: 1, at: NOW + 1, source: "ticket_page" });

		expect(await setPlusOneMailingList(env.DB, code, false, NOW + 3)).toBe("left");
		expect(await consent(code)).toEqual({ yes: 0, at: null, source: null });
		expect(await ticketByCode(env.DB, code)).toMatchObject({ mailingList: false });
	});

	it("is offered only on a Plus-One's Ticket: a Guest's Ticket or an unknown code changes nothing", async () => {
		const result = await recordAssistedSale(env.DB, sale(), NOW);
		if (!result.ok) throw new Error("sale refused");

		expect(await setPlusOneMailingList(env.DB, result.ticketCode, true, NOW)).toBe("not-found");
		expect(await consent(result.ticketCode)).toEqual({ yes: 0, at: null, source: null });
		expect(await ticketByCode(env.DB, result.ticketCode)).toMatchObject({ kind: "guest", mailingList: null });
		expect(await setPlusOneMailingList(env.DB, "A".repeat(26), true, NOW)).toBe("not-found");
		expect(await setPlusOneMailingList(env.DB, "not-a-code", true, NOW)).toBe("not-found");
	});
});

describe("a Plus-One near capacity", () => {
	it("is refused when only one Place is left, writing nothing, while the Guest alone still fits", async () => {
		await setCapacity(3);
		expect((await recordAssistedSale(env.DB, sale({ plusOne: null }), NOW)).ok).toBe(true);
		expect((await recordAssistedSale(env.DB, sale({ plusOne: null }), NOW)).ok).toBe(true);

		const refused = sale();
		expect(await recordAssistedSale(env.DB, refused, NOW)).toEqual({ ok: false, reason: "one-place-left" });
		expect(await saleFor(env.DB, refused.saleId, rep)).toBeNull();
		expect(await placesLeft(env.DB, NOW)).toBe(1);

		expect((await recordAssistedSale(env.DB, sale({ plusOne: null }), NOW)).ok).toBe(true);
		expect(await recordAssistedSale(env.DB, sale(), NOW)).toEqual({ ok: false, reason: "sold-out" });
	});

	it("takes the last two Places", async () => {
		await setCapacity(2);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);
		expect(await placesLeft(env.DB, NOW)).toBe(0);
	});

	it("lets only one of many Reps racing for the last two Places succeed", async () => {
		await setCapacity(4);
		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);

		const results = await Promise.all(Array.from({ length: 10 }, () => recordAssistedSale(env.DB, sale(), NOW)));

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(await placesLeft(env.DB, NOW)).toBe(0);
		const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets").first<{ n: number }>())!;
		expect(n).toBe(4);
	});
});
