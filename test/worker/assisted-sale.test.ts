import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { recordAssistedSale, saleFor, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { repBalance } from "../../src/lib/handovers";
import { placesLeft } from "../../src/lib/sales/places";
import { getSettings } from "../../src/lib/settings";
import { createSquadHold } from "../../src/lib/squads/hold";
import { recordAssistedSquad, squadSaleFor, type AssistedSquadInput } from "../../src/lib/squads/assisted";
import type { SquadInput } from "../../src/lib/squads/squad";
import { makePromoter } from "./promoter-helpers";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let n = 0;

async function newRep(name = "Ada Rep") {
	const email = `sale-rep-${++n}@example.test`;
	await addStaff(env.DB, { email, name, role: "rep" }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

const sale = (repId: number, overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId,
	name: "Test Guest",
	phone: "0803 000 0001",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

describe("an Assisted Sale", () => {
	it("records a paid Registration with the Rep and payment note, and issues a Guest Ticket", async () => {
		const rep = await newRep();

		const result = await recordAssistedSale(
			env.DB,
			sale(rep.id, { name: "  Kemi Test ", payment: "transfer", note: "GTB transfer", mailingList: true }),
			NOW,
		);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.ticketCode).toMatch(/^[A-Z2-7]{26}$/);

		expect(await saleFor(env.DB, result.registrationId, rep)).toEqual({
			registrationId: result.registrationId,
			status: "paid",
			channel: "assisted",
			repId: rep.id,
			guestName: "Kemi Test",
			guestPhone: "2348030000001",
			guestEmail: null,
			payment: "transfer",
			note: "GTB transfer",
			amountKobo: 6000000,
			mailingList: true,
			paidAt: NOW,
			ticketCode: result.ticketCode,
			plusOne: null,
			room: false,
			cancellation: null,
			committee: null,
		});
		expect(await ticketByCode(env.DB, result.ticketCode)).toEqual({
			code: result.ticketCode,
			kind: "guest",
			name: "Kemi Test",
			mailingList: null,
			room: false,
			paidWithCode: null,
			squad: null,
		});
	});

	it("records one sale when the same form is submitted twice, and returns the same Ticket", async () => {
		const rep = await newRep();
		const input = sale(rep.id, { name: "Double Tap" });

		const first = await recordAssistedSale(env.DB, input, NOW);
		const second = await recordAssistedSale(env.DB, input, NOW + 1500);

		expect(first.ok).toBe(true);
		expect(second).toEqual(first);
		const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets WHERE name = 'Double Tap'").first<{ n: number }>())!;
		expect(n).toBe(1);
	});

	it("refuses a missing name, an unusable phone or email, or no payment method, naming each field and writing nothing", async () => {
		const rep = await newRep();
		const cases: [Partial<SaleInput>, (keyof SaleInput)[]][] = [
			[{ name: "   " }, ["name"]],
			[{ name: "x".repeat(101) }, ["name"]],
			[{ phone: "" }, ["phone"]],
			[{ phone: "0803 000" }, ["phone"]],
			[{ phone: "call me" }, ["phone"]],
			[{ email: "not-an-email" }, ["email"]],
			[{ payment: "card" as never }, ["payment"]],
			[{ note: "n".repeat(201) }, ["note"]],
			[{ saleId: "1" }, ["saleId"]],
			[{ name: "", phone: "1", email: "@" }, ["name", "phone", "email"]],
		];

		for (const [overrides, fields] of cases) {
			const input = sale(rep.id, overrides);
			expect(await recordAssistedSale(env.DB, input, NOW), JSON.stringify(overrides)).toEqual({
				ok: false,
				reason: "invalid",
				fields,
			});
			expect(await saleFor(env.DB, input.saleId, rep)).toBeNull();
		}
	});

	it("keeps an email address, lower-cased, when the Guest gives one", async () => {
		const rep = await newRep();
		const result = await recordAssistedSale(env.DB, sale(rep.id, { email: " Guest.One@Example.TEST " }), NOW);

		expect(result.ok && (await saleFor(env.DB, result.registrationId, rep))?.guestEmail).toBe("guest.one@example.test");
	});

	it("is visible to its own Rep and to Admins, and to no other Rep", async () => {
		const rep = await newRep();
		const other = await newRep("Other Rep");
		const admin = { id: 999_999, name: "Admin", email: "admin@example.test", role: "admin" as const };
		const result = await recordAssistedSale(env.DB, sale(rep.id), NOW);
		if (!result.ok) throw new Error("sale refused");

		expect(await saleFor(env.DB, result.registrationId, other)).toBeNull();
		expect(await saleFor(env.DB, result.registrationId, admin)).toMatchObject({ repId: rep.id });
		expect(await saleFor(env.DB, crypto.randomUUID(), admin)).toBeNull();
	});

	it("does not let another Rep reuse a sale id", async () => {
		const rep = await newRep();
		const other = await newRep("Other Rep");
		const input = sale(rep.id);
		await recordAssistedSale(env.DB, input, NOW);

		expect(await recordAssistedSale(env.DB, { ...input, repId: other.id }, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["saleId"],
		});
	});
});

describe("an Assisted Sale with a Promoter Code", () => {
	const recorded = (id: string) =>
		env.DB.prepare("SELECT promoter_id AS promoterId, discount_kobo AS discountKobo, amount_due AS amountDue FROM registrations WHERE id = ?1")
			.bind(id)
			.first();

	it("charges the discounted price, counts on the code, and the Rep owes the discounted amount", async () => {
		const rep = await newRep();
		const promoter = await makePromoter(NOW, { code: "REPSALE", percent: 20 });

		const result = await recordAssistedSale(env.DB, sale(rep.id, { code: "repsale", phone: "0803 000 0601" }), NOW);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		// 20% of ₦60,000 is ₦12,000.
		expect(await recorded(result.registrationId)).toEqual({ promoterId: promoter.id, discountKobo: 1200000, amountDue: 4800000 });
		expect(await repBalance(env.DB, rep.id)).toBe(4800000);
	});

	it("refuses an unknown, ended or used-up code, writing nothing", async () => {
		const rep = await newRep();
		await makePromoter(NOW, { code: "REPENDED", endsAt: NOW });
		await makePromoter(NOW, { code: "REPONE", maxRegistrations: 1 });
		const first = await recordAssistedSale(env.DB, sale(rep.id, { code: "REPONE", phone: "0803 000 0602" }), NOW);

		expect(first.ok).toBe(true);
		expect(await recordAssistedSale(env.DB, sale(rep.id, { code: "REPNOSUCH" }), NOW)).toEqual({ ok: false, reason: "code-unknown" });
		expect(await recordAssistedSale(env.DB, sale(rep.id, { code: "REPENDED" }), NOW)).toEqual({ ok: false, reason: "code-ended" });
		expect(await recordAssistedSale(env.DB, sale(rep.id, { code: "REPONE" }), NOW)).toEqual({ ok: false, reason: "code-used-up" });
		expect(await repBalance(env.DB, rep.id)).toBe(5400000);
	});

	it("gives the slot back when an Admin cancels the Registration", async () => {
		const rep = await newRep();
		const email = `sale-admin-${++n}@example.test`;
		await addStaff(env.DB, { email, name: "Sale Admin", role: "admin" }, NOW);
		const admin = (await findActiveStaff(env.DB, email))!;
		await makePromoter(NOW, { code: "REPBACK", maxRegistrations: 1 });
		const first = await recordAssistedSale(env.DB, sale(rep.id, { code: "REPBACK", phone: "0803 000 0603" }), NOW);
		if (!first.ok) throw new Error("setup");

		await cancelRegistration(env.DB, first.registrationId, { note: "Asked for a refund", confirmed: true }, admin, NOW + 1000);

		expect(await recordAssistedSale(env.DB, sale(rep.id, { code: "REPBACK", phone: "0803 000 0604" }), NOW + 2000)).toMatchObject({ ok: true });
	});
});

describe("a Squad recorded as an Assisted Sale", () => {
	const SALES_OPEN = Date.parse("2026-11-01T00:00:00+01:00");
	const SQUADS_END = Date.parse("2026-12-02T23:59:00+01:00");
	beforeEach(async () => {
		await env.DB.prepare(
			"UPDATE settings SET squads_on = 1, squad_price_kobo = 20000000, capacity = 200, sales_open_at = ?1, squads_end_at = ?2 WHERE id = 1",
		)
			.bind(SALES_OPEN, SQUADS_END)
			.run();
	});

	let phones = 0;
	/** A Squad's form with its own name and phones. */
	const squad = (squadName: string, overrides: Partial<SquadInput> = {}): SquadInput => {
		const phone = () => `0803 500 ${String(++phones).padStart(4, "0")}`;
		return {
			squadName,
			lead: { name: "Ada Lead", phone: phone(), email: "ada@example.test", mailingList: false },
			members: ["Bisi Two", "Chidi Three", "Dayo Four", "Efe Five"].map((name) => ({ name, phone: phone(), email: "" })),
			...overrides,
		};
	};
	const squadSale = (repId: number, squadInput: SquadInput, overrides: Partial<AssistedSquadInput> = {}): AssistedSquadInput => ({
		saleId: crypto.randomUUID(),
		repId,
		payment: "cash",
		note: "",
		squad: squadInput,
		...overrides,
	});

	it("records five paid Registrations with a Guest Ticket each, at the Squad share, and the Rep owes ₦200,000", async () => {
		const rep = await newRep();
		const input = squadSale(
			rep.id,
			squad("Surulere Lions", {
				lead: { name: " Ada Lead ", phone: "0803 600 0001", email: "Ada@Example.TEST", mailingList: true },
				members: [
					{ name: "Bisi Two", phone: "0803 600 0002", email: "bisi@example.test" },
					{ name: "Chidi Three", phone: "0803 600 0001", email: "" },
					{ name: "Dayo Four", phone: "0803 600 0004", email: "" },
					{ name: "Efe Five", phone: "0803 600 0005", email: "" },
				],
			}),
			{ payment: "transfer", note: "GTB transfer from Ada" },
		);

		const result = await recordAssistedSquad(env.DB, input, NOW);

		expect(result).toEqual({ ok: true, squadId: input.saleId });
		const recorded = await squadSaleFor(env.DB, input.saleId, rep);
		const member = { status: "paid", ticketCode: expect.stringMatching(/^[A-Z2-7]{26}$/) };
		expect(recorded).toEqual({
			squadId: input.saleId,
			name: "Surulere Lions",
			channel: "assisted",
			repId: rep.id,
			payment: "transfer",
			note: "GTB transfer from Ada",
			paidAt: NOW,
			amountKobo: 20_000_000,
			members: [
				{ ...member, registrationId: expect.any(String), lead: true, name: "Ada Lead", phone: "2348036000001", email: "ada@example.test" },
				{ ...member, registrationId: expect.any(String), lead: false, name: "Bisi Two", phone: "2348036000002", email: "bisi@example.test" },
				{ ...member, registrationId: expect.any(String), lead: false, name: "Chidi Three", phone: "2348036000001", email: null },
				{ ...member, registrationId: expect.any(String), lead: false, name: "Dayo Four", phone: "2348036000004", email: null },
				{ ...member, registrationId: expect.any(String), lead: false, name: "Efe Five", phone: "2348036000005", email: null },
			],
		});
		// Each member is an Assisted Sale of their own, at the Squad share, with no Plus-One or room.
		for (const m of recorded!.members) {
			expect(await saleFor(env.DB, m.registrationId, rep)).toMatchObject({
				status: "paid",
				channel: "assisted",
				repId: rep.id,
				payment: "transfer",
				amountKobo: 4_000_000,
				plusOne: null,
				room: false,
				mailingList: m.lead,
			});
			expect(await ticketByCode(env.DB, m.ticketCode!)).toMatchObject({ kind: "guest", name: m.name });
		}
		expect(await repBalance(env.DB, rep.id)).toBe(20_000_000);
		expect(await getSettings(env.DB)).toMatchObject({ priceFrozen: true, squadPriceFrozen: true });
	});

	/** Leaves `free` Places, whatever earlier tests in this file sold. */
	const leavePlaces = async (free: number) => {
		const { capacity } = await getSettings(env.DB);
		const left = await placesLeft(env.DB, NOW);
		await env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity - left + free).run();
	};

	it.each([
		["switched off", "UPDATE settings SET squads_on = 0 WHERE id = 1", NOW],
		["at their end", null, SQUADS_END],
		["before online sales open", `UPDATE settings SET sales_open_at = ${NOW + 1} WHERE id = 1`, NOW],
	])("refuses a Squad, writing nothing, when Squads are %s", async (_, sql, now) => {
		const rep = await newRep();
		if (sql) await env.DB.prepare(sql).run();
		const input = squadSale(rep.id, squad("Closed Squad"));

		expect(await recordAssistedSquad(env.DB, input, now)).toEqual({ ok: false, reason: "squads-closed" });
		expect(await squadSaleFor(env.DB, input.saleId, rep)).toBeNull();
		expect(await repBalance(env.DB, rep.id)).toBe(0);
	});

	it("refuses a name a paid or held Squad has in another case, writing nothing", async () => {
		const rep = await newRep();
		expect((await recordAssistedSquad(env.DB, squadSale(rep.id, squad("Ikeja Wolves")), NOW)).ok).toBe(true);
		expect((await createSquadHold(env.DB, squad("Ọ̀ṣun Squad"), NOW)).ok).toBe(true);

		for (const name of ["IKEJA WOLVES", "ọ̀ṣun squad"]) {
			const input = squadSale(rep.id, squad(name));
			expect(await recordAssistedSquad(env.DB, input, NOW + 1), name).toEqual({ ok: false, reason: "name-taken" });
			expect(await squadSaleFor(env.DB, input.saleId, rep)).toBeNull();
		}
		expect(await repBalance(env.DB, rep.id)).toBe(20_000_000);
	});

	it("refuses a Squad when fewer than 5 Places are free, saying how many, and writes nothing", async () => {
		const rep = await newRep();
		await leavePlaces(4);
		const input = squadSale(rep.id, squad("Too Late"));

		expect(await recordAssistedSquad(env.DB, input, NOW)).toEqual({ ok: false, reason: "sold-out", placesLeft: 4 });
		expect(await squadSaleFor(env.DB, input.saleId, rep)).toBeNull();
		expect(await placesLeft(env.DB, NOW)).toBe(4);
	});

	it("gives the last 5 Places to one of two Reps recording at once", async () => {
		const rep = await newRep();
		const other = await newRep("Other Rep");
		await leavePlaces(5);

		const results = await Promise.all([
			recordAssistedSquad(env.DB, squadSale(rep.id, squad("First Five")), NOW),
			recordAssistedSquad(env.DB, squadSale(other.id, squad("Second Five")), NOW),
		]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "sold-out", placesLeft: 0 }]);
		expect((await repBalance(env.DB, rep.id)) + (await repBalance(env.DB, other.id))).toBe(20_000_000);
	});

	it("records one Squad when the same form is submitted twice, and does not let another Rep reuse its id", async () => {
		const rep = await newRep();
		const other = await newRep("Other Rep");
		const input = squadSale(rep.id, squad("Double Tap Squad"));

		const first = await recordAssistedSquad(env.DB, input, NOW);
		const second = await recordAssistedSquad(env.DB, input, NOW + 1500);

		expect(first).toEqual({ ok: true, squadId: input.saleId });
		expect(second).toEqual(first);
		expect((await squadSaleFor(env.DB, input.saleId, rep))?.members).toHaveLength(5);
		expect(await repBalance(env.DB, rep.id)).toBe(20_000_000);
		expect(await recordAssistedSquad(env.DB, { ...input, repId: other.id }, NOW + 3000)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["saleId"],
		});
		expect(await repBalance(env.DB, other.id)).toBe(0);
	});

	it("refuses a recorded form sent again with another Squad's details, so that Squad is not lost", async () => {
		const rep = await newRep();
		const input = squadSale(rep.id, squad("Back Button A"));
		await recordAssistedSquad(env.DB, input, NOW);

		expect(await recordAssistedSquad(env.DB, { ...input, squad: squad("Back Button B") }, NOW + 60_000)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["saleId"],
		});
		expect(await repBalance(env.DB, rep.id)).toBe(20_000_000);
	});

	it("refuses an unusable Squad form, sale id, payment method or note, naming each field and writing nothing", async () => {
		const rep = await newRep();
		const base = squad("Form Errors");
		const cases: [Partial<AssistedSquadInput>, string[]][] = [
			[{ saleId: "1" }, ["saleId"]],
			[{ payment: "card" as never }, ["payment"]],
			[{ note: "n".repeat(201) }, ["note"]],
			[{ squad: { ...base, squadName: "" } }, ["squadName"]],
			[
				{ saleId: "1", squad: { ...base, lead: { ...base.lead, email: "" }, members: [...base.members.slice(0, 3), { name: "", phone: "1", email: "" }] }, payment: "" as never },
				["saleId", "email", "member5Name", "member5Phone", "payment"],
			],
		];
		for (const [overrides, fields] of cases) {
			const input = squadSale(rep.id, base, overrides);
			expect(await recordAssistedSquad(env.DB, input, NOW), JSON.stringify(fields)).toEqual({ ok: false, reason: "invalid", fields });
		}
		expect(await repBalance(env.DB, rep.id)).toBe(0);
	});

	it("is visible to its own Rep and to Admins, and to no other Rep", async () => {
		const rep = await newRep();
		const other = await newRep("Other Rep");
		const admin = { id: 999_999, name: "Admin", email: "admin@example.test", role: "admin" as const };
		const input = squadSale(rep.id, squad("Seen By Few"));
		await recordAssistedSquad(env.DB, input, NOW);

		expect(await squadSaleFor(env.DB, input.saleId, other)).toBeNull();
		expect(await squadSaleFor(env.DB, input.saleId, admin)).toMatchObject({ repId: rep.id, name: "Seen By Few" });
	});
});
