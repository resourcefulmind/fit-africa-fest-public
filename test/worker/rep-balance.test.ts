import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff, removeStaff } from "../../src/lib/auth/staff";
import { handoversFor, recordHandover, repBalance, repBalances } from "../../src/lib/handovers";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { repSales } from "../../src/lib/sales/rep-sales";
import { recordAssistedSquad, squadSaleFor } from "../../src/lib/squads/assisted";
import { cancelRegistration } from "../../src/lib/admin/cancel";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
// The seeded price: ₦60,000.
const PRICE = 6_000_000;
let n = 0;

async function newStaff(role: StaffMember["role"], name = "Test Staff"): Promise<StaffMember> {
	const email = `balance-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function sell(rep: StaffMember, count = 1): Promise<void> {
	for (let i = 0; i < count; i++) {
		const result = await recordAssistedSale(
			env.DB,
			{
				saleId: crypto.randomUUID(),
				repId: rep.id,
				name: `Balance Guest ${i}`,
				phone: "0803 000 0001",
				email: "",
				payment: "cash",
				note: "",
				mailingList: false,
			},
			NOW,
		);
		expect(result.ok).toBe(true);
	}
}

const handover = (repId: number, amountKobo: number, note = "Cash to Bimpe") => ({
	handoverId: crypto.randomUUID() as string,
	repId,
	amountKobo,
	note,
});

describe("a Rep's balance", () => {
	it("is their Assisted Sales minus their Handovers, and reads zero after the final Handover", async () => {
		const admin = await newStaff("admin", "Bimpe Admin");
		const rep = await newStaff("rep", "Tolu Rep");

		expect(await repBalance(env.DB, rep.id)).toBe(0);
		await sell(rep, 3);
		expect(await repBalance(env.DB, rep.id)).toBe(18_000_000);

		expect(await recordHandover(env.DB, handover(rep.id, 10_000_000), admin, NOW + 1)).toEqual({
			ok: true,
			balanceKobo: 8_000_000,
		});
		expect(await repBalance(env.DB, rep.id)).toBe(8_000_000);

		expect(await recordHandover(env.DB, handover(rep.id, 8_000_000), admin, NOW + 2)).toEqual({
			ok: true,
			balanceKobo: 0,
		});
		expect(await repBalance(env.DB, rep.id)).toBe(0);
	});

	it("counts a sale with a Plus-One once, since the Plus-One is in the Guest's price", async () => {
		const rep = await newStaff("rep", "Plus Rep");
		const result = await recordAssistedSale(
			env.DB,
			{
				saleId: crypto.randomUUID(),
				repId: rep.id,
				name: "Guest With Plus-One",
				phone: "0803 000 0004",
				email: "",
				payment: "cash",
				note: "",
				mailingList: false,
				plusOne: { name: "Their Plus-One", phone: "0803 000 0005", email: "" },
			},
			NOW,
		);

		expect(result.ok).toBe(true);
		expect(await repBalance(env.DB, rep.id)).toBe(PRICE);
		expect(await repSales(env.DB, rep.id)).toHaveLength(1);
	});

	it("is credited with money a Guest paid straight to the finance lead, as a Handover with its note", async () => {
		const admin = await newStaff("admin", "Bimpe Admin");
		const rep = await newStaff("rep", "Femi Rep");
		await sell(rep, 2);

		const result = await recordHandover(
			env.DB,
			handover(rep.id, PRICE, "  Guest paid Bimpe directly by transfer "),
			admin,
			NOW + 1,
		);

		expect(result).toEqual({ ok: true, balanceKobo: PRICE });
		expect(await handoversFor(env.DB, rep.id)).toEqual([
			{
				repId: rep.id,
				repName: "Femi Rep",
				amountKobo: PRICE,
				note: "Guest paid Bimpe directly by transfer",
				recordedByName: "Bimpe Admin",
				createdAt: NOW + 1,
			},
		]);
	});
});

describe("recording a Handover", () => {
	it("is refused for anyone but an active Admin, and writes nothing", async () => {
		const rep = await newStaff("rep", "Owing Rep");
		const otherRep = await newStaff("rep");
		const door = await newStaff("door");
		const removedAdmin = await newStaff("admin");
		await newStaff("admin");
		await removeStaff(env.DB, removedAdmin.id);
		await sell(rep);

		for (const recorder of [rep, otherRep, door, removedAdmin]) {
			expect(await recordHandover(env.DB, handover(rep.id, PRICE), recorder, NOW + 1), recorder.role).toEqual({
				ok: false,
				reason: "forbidden",
			});
		}
		expect(await repBalance(env.DB, rep.id)).toBe(PRICE);
		expect(await handoversFor(env.DB, rep.id)).toEqual([]);
	});

	it("refuses a missing or unusable amount or note, naming each field and writing nothing", async () => {
		const admin = await newStaff("admin");
		const rep = await newStaff("rep");
		await sell(rep);

		const cases: [Partial<ReturnType<typeof handover>>, string[]][] = [
			[{ amountKobo: 0 }, ["amountKobo"]],
			[{ amountKobo: -100 }, ["amountKobo"]],
			[{ amountKobo: 10.5 }, ["amountKobo"]],
			[{ amountKobo: Number.NaN }, ["amountKobo"]],
			[{ note: "   " }, ["note"]],
			[{ note: "n".repeat(201) }, ["note"]],
			[{ handoverId: "1" }, ["handoverId"]],
			[{ amountKobo: 0, note: "" }, ["amountKobo", "note"]],
		];
		for (const [overrides, fields] of cases) {
			expect(
				await recordHandover(env.DB, { ...handover(rep.id, PRICE), ...overrides }, admin, NOW + 1),
				JSON.stringify(overrides),
			).toEqual({ ok: false, reason: "invalid", fields });
		}
		expect(await repBalance(env.DB, rep.id)).toBe(PRICE);
	});

	it("refuses more than the Rep owes, so a balance never goes below zero", async () => {
		const admin = await newStaff("admin");
		const rep = await newStaff("rep");
		await sell(rep);

		expect(await recordHandover(env.DB, handover(rep.id, PRICE + 1), admin, NOW + 1)).toEqual({
			ok: false,
			reason: "more-than-owed",
			owedKobo: PRICE,
		});
		const nobody = await newStaff("rep");
		expect(await recordHandover(env.DB, handover(nobody.id, 100), admin, NOW + 1)).toEqual({
			ok: false,
			reason: "more-than-owed",
			owedKobo: 0,
		});
		expect(await repBalance(env.DB, rep.id)).toBe(PRICE);
	});

	it("records one Handover when the same form is submitted twice", async () => {
		const admin = await newStaff("admin");
		const rep = await newStaff("rep");
		await sell(rep, 2);
		const input = handover(rep.id, PRICE);

		const first = await recordHandover(env.DB, input, admin, NOW + 1);
		const second = await recordHandover(env.DB, input, admin, NOW + 2);

		expect(first).toEqual({ ok: true, balanceKobo: PRICE });
		expect(second).toEqual(first);
		expect(await handoversFor(env.DB, rep.id)).toHaveLength(1);
	});
});

describe("a Rep's sales list", () => {
	it("holds only their own Assisted Sales, newest first", async () => {
		const rep = await newStaff("rep");
		const other = await newStaff("rep");
		const first = await recordAssistedSale(
			env.DB,
			{ saleId: crypto.randomUUID(), repId: rep.id, name: "First Guest", phone: "08030000002", email: "", payment: "cash", note: "", mailingList: false },
			NOW,
		);
		const second = await recordAssistedSale(
			env.DB,
			{ saleId: crypto.randomUUID(), repId: rep.id, name: "Second Guest", phone: "08030000003", email: "", payment: "transfer", note: "", mailingList: false },
			NOW + 60_000,
		);
		await sell(other, 2);
		if (!first.ok || !second.ok) throw new Error("sales failed");

		expect(await repSales(env.DB, rep.id)).toEqual([
			{ registrationId: second.registrationId, guestName: "Second Guest", amountKobo: PRICE, payment: "transfer", paidAt: NOW + 60_000, cancelled: false, squad: null },
			{ registrationId: first.registrationId, guestName: "First Guest", amountKobo: PRICE, payment: "cash", paidAt: NOW, cancelled: false, squad: null },
		]);
		expect(await repSales(env.DB, other.id)).toHaveLength(2);
		expect((await repSales(env.DB, other.id)).map((s) => s.guestName)).not.toContain("First Guest");
	});
});

describe("a Squad sold by a Rep", () => {
	it("owes the Squad price, and counts as one sale on the Rep's list and in the Admin balances", async () => {
		await env.DB.prepare("UPDATE settings SET squads_on = 1, squad_price_kobo = 20000000 WHERE id = 1").run();
		const rep = await newStaff("rep", "Squad Rep");
		await sell(rep);
		const squadId = crypto.randomUUID();
		const result = await recordAssistedSquad(
			env.DB,
			{
				saleId: squadId,
				repId: rep.id,
				payment: "transfer",
				note: "",
				squad: {
					squadName: "Balance Squad",
					lead: { name: "Lead Guest", phone: "0803 000 0101", email: "lead@example.test", mailingList: false },
					members: [2, 3, 4, 5].map((i) => ({ name: `Member ${i}`, phone: `0803 000 010${i}`, email: "" })),
				},
			},
			NOW + 60_000,
		);
		expect(result.ok).toBe(true);

		expect(await repBalance(env.DB, rep.id)).toBe(PRICE + 20_000_000);
		const [squadLine, single] = await repSales(env.DB, rep.id);
		expect(squadLine).toEqual({
			registrationId: expect.any(String),
			guestName: "Lead Guest",
			amountKobo: 20_000_000,
			payment: "transfer",
			paidAt: NOW + 60_000,
			cancelled: false,
			squad: { id: squadId, name: "Balance Squad", cancelled: 0 },
		});
		expect(single).toMatchObject({ guestName: "Balance Guest 0", amountKobo: PRICE, squad: null });
		expect((await repBalances(env.DB)).find((row) => row.repId === rep.id)).toMatchObject({
			sales: 2,
			soldKobo: PRICE + 20_000_000,
			owedKobo: PRICE + 20_000_000,
		});
	});
});

describe("a Squad with a member cancelled", () => {
	it("still owes the Squad price, and the Rep's list says how many members were cancelled", async () => {
		await env.DB.prepare("UPDATE settings SET squads_on = 1, squad_price_kobo = 20000000 WHERE id = 1").run();
		const admin = await newStaff("admin", "Cancelling Admin");
		const rep = await newStaff("rep", "Cancel Squad Rep");
		const squadId = crypto.randomUUID();
		await recordAssistedSquad(
			env.DB,
			{
				saleId: squadId,
				repId: rep.id,
				payment: "cash",
				note: "",
				squad: {
					squadName: "Half Cancelled",
					lead: { name: "Lead Guest", phone: "0803 000 0201", email: "lead2@example.test", mailingList: false },
					members: [2, 3, 4, 5].map((i) => ({ name: `Member ${i}`, phone: `0803 000 020${i}`, email: "" })),
				},
			},
			NOW,
		);
		const member = (await squadSaleFor(env.DB, squadId, rep))!.members[1];

		await cancelRegistration(env.DB, member.registrationId, { note: "Cannot come", confirmed: true }, admin, NOW + 1000);

		expect(await repBalance(env.DB, rep.id)).toBe(20_000_000);
		expect(await repSales(env.DB, rep.id)).toEqual([
			expect.objectContaining({ amountKobo: 20_000_000, cancelled: false, squad: { id: squadId, name: "Half Cancelled", cancelled: 1 } }),
		]);
	});
});

describe("the balances Admins see", () => {
	it("list every Rep, and anyone else who sold, with what each collected, handed over and owes", async () => {
		const admin = await newStaff("admin", "Selling Admin");
		const quiet = await newStaff("rep", "Quiet Rep");
		const busy = await newStaff("rep", "Busy Rep");
		const gone = await newStaff("rep", "Gone Rep");
		const door = await newStaff("door", "Door Person");
		await sell(busy, 2);
		await sell(gone);
		await sell(admin);
		await recordHandover(env.DB, handover(busy.id, PRICE), admin, NOW + 1);
		await removeStaff(env.DB, gone.id);

		const mine = (await repBalances(env.DB)).filter((row) =>
			[admin.id, quiet.id, busy.id, gone.id, door.id].includes(row.repId),
		);

		expect(mine).toEqual([
			{ repId: busy.id, name: "Busy Rep", active: true, sales: 2, soldKobo: 2 * PRICE, handedOverKobo: PRICE, owedKobo: PRICE },
			{ repId: gone.id, name: "Gone Rep", active: false, sales: 1, soldKobo: PRICE, handedOverKobo: 0, owedKobo: PRICE },
			{ repId: admin.id, name: "Selling Admin", active: true, sales: 1, soldKobo: PRICE, handedOverKobo: 0, owedKobo: PRICE },
			{ repId: quiet.id, name: "Quiet Rep", active: true, sales: 0, soldKobo: 0, handedOverKobo: 0, owedKobo: 0 },
		]);
	});
});
