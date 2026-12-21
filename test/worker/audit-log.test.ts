import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, bootstrapAdmins, changeRole, findActiveStaff, removeStaff } from "../../src/lib/auth/staff";
import { recordHandover } from "../../src/lib/handovers";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { setPlusOneMailingList } from "../../src/lib/sales/plus-one";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let n = 0;

async function newStaff(role: StaffMember["role"], name = "Audit Staff"): Promise<StaffMember> {
	const email = `audit-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

const sale = (repId: number, overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId,
	name: "Audit Guest",
	phone: "0803 000 0001",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

/** The audit entries about one subject, oldest first. */
async function entriesFor(subjectId: string | number) {
	return (await listAudit(env.DB, { limit: 500 })).filter((e) => e.subjectId === String(subjectId)).reverse();
}

describe("the audit log", () => {
	it("records an Assisted Sale once, naming its Rep, and never a replay or a refused sale", async () => {
		const rep = await newStaff("rep", "Audit Rep");
		const input = sale(rep.id, { payment: "transfer" });

		const result = await recordAssistedSale(env.DB, input, NOW);
		await recordAssistedSale(env.DB, input, NOW + 1000);
		await recordAssistedSale(env.DB, sale(rep.id, { phone: "1" }), NOW);

		expect(result.ok).toBe(true);
		expect(await entriesFor(input.saleId)).toEqual([
			{
				id: expect.any(Number),
				at: NOW,
				actorId: rep.id,
				actorName: "Audit Rep",
				action: "sale.recorded",
				subject: "registration",
				subjectId: input.saleId,
				// The amount is the Registration's own amount_due; no Guest details here.
				detail: { payment: "transfer", plusOne: false, room: false },
			},
		]);
	});

	it("records a Handover once, naming the Admin who recorded it, and never a refused one", async () => {
		const admin = await newStaff("admin", "Audit Admin");
		const rep = await newStaff("rep");
		await recordAssistedSale(env.DB, sale(rep.id), NOW);
		const input = { handoverId: crypto.randomUUID(), repId: rep.id, amountKobo: 6_000_000, note: "Cash to Bimpe" };
		const tooMuch = { ...input, handoverId: crypto.randomUUID(), amountKobo: 100 };
		const byRep = { ...input, handoverId: crypto.randomUUID() };

		expect((await recordHandover(env.DB, input, admin, NOW + 1)).ok).toBe(true);
		await recordHandover(env.DB, input, admin, NOW + 2);
		await recordHandover(env.DB, tooMuch, admin, NOW + 3);
		await recordHandover(env.DB, byRep, rep, NOW + 4);

		expect(await entriesFor(input.handoverId)).toEqual([
			{
				id: expect.any(Number),
				at: NOW + 1,
				actorId: admin.id,
				actorName: "Audit Admin",
				action: "handover.recorded",
				subject: "handover",
				subjectId: input.handoverId,
				detail: { repId: rep.id, amountKobo: 6_000_000, note: "Cash to Bimpe" },
			},
		]);
		expect(await entriesFor(tooMuch.handoverId)).toEqual([]);
		expect(await entriesFor(byRep.handoverId)).toEqual([]);
	});

	it("records staff being added, changing role and being removed, by whom, and never a refused change", async () => {
		const admin = await newStaff("admin", "Staff Admin");
		const email = `audit-new-${++n}@example.test`;

		expect(await addStaff(env.DB, { email, name: "New Person", role: "rep" }, NOW + 1, admin.id)).toEqual({ ok: true });
		const person = (await findActiveStaff(env.DB, email))!;
		expect(await addStaff(env.DB, { email, name: "Again", role: "door" }, NOW + 2, admin.id)).toMatchObject({ ok: false });
		expect(await changeRole(env.DB, person.id, "door", admin.id, NOW + 3)).toEqual({ ok: true });
		expect(await removeStaff(env.DB, person.id, admin.id, NOW + 4)).toEqual({ ok: true });
		expect(await removeStaff(env.DB, person.id, admin.id, NOW + 5)).toMatchObject({ ok: false });
		expect(await addStaff(env.DB, { email, name: "Back Again", role: "rep" }, NOW + 6, admin.id)).toEqual({ ok: true });

		const entries = (await entriesFor(person.id)).filter((e) => e.subject === "staff");
		expect(entries.map(({ at, actorId, action, detail }) => ({ at, actorId, action, detail }))).toEqual([
			{ at: NOW + 1, actorId: admin.id, action: "staff.added", detail: { email, role: "rep" } },
			{ at: NOW + 3, actorId: admin.id, action: "staff.role_changed", detail: { role: "door" } },
			{ at: NOW + 4, actorId: admin.id, action: "staff.removed", detail: null },
			{ at: NOW + 6, actorId: admin.id, action: "staff.added", detail: { email, role: "rep" } },
		]);
	});

	it("does not record refusing to remove or demote the last Admin", async () => {
		// Storage is shared in this file, so make this Admin the only active one first.
		const { results } = await env.DB.prepare(`SELECT id FROM staff WHERE role = 'admin' AND active = 1`).all<{ id: number }>();
		const last = await newStaff("admin", "Last Admin");
		for (const { id } of results) await removeStaff(env.DB, id, last.id, NOW);

		expect(await removeStaff(env.DB, last.id, last.id, NOW + 1)).toEqual({ ok: false, reason: "last-admin" });
		expect(await changeRole(env.DB, last.id, "rep", last.id, NOW + 2)).toEqual({ ok: false, reason: "last-admin" });

		expect((await entriesFor(last.id)).filter((e) => e.at > NOW)).toEqual([]);
	});

	it("records bootstrap Admins added at sign-in as made by the system, once", async () => {
		const email = `audit-boot-${++n}@example.test`;
		await bootstrapAdmins(env.DB, email, NOW);
		await bootstrapAdmins(env.DB, email, NOW + 1);
		const boot = (await findActiveStaff(env.DB, email))!;

		expect((await entriesFor(boot.id)).map(({ actorId, actorName, action }) => ({ actorId, actorName, action }))).toEqual([
			{ actorId: null, actorName: null, action: "staff.added" },
		]);
	});

	it("records a Plus-One's Mailing List answer on their Ticket as made by no staff member, and never an unknown code", async () => {
		const rep = await newStaff("rep");
		const result = await recordAssistedSale(
			env.DB,
			sale(rep.id, { plusOne: { name: "Audit Plus-One", phone: "0803 000 0006", email: "" } }),
			NOW,
		);
		if (!result.ok || result.plusOneTicketCode === null) throw new Error("sale failed");
		const ticket = await env.DB.prepare(`SELECT id FROM tickets WHERE code = ?1`)
			.bind(result.plusOneTicketCode)
			.first<{ id: string }>();

		expect(await setPlusOneMailingList(env.DB, result.plusOneTicketCode, true, NOW + 1)).toBe("joined");
		expect(await setPlusOneMailingList(env.DB, result.plusOneTicketCode, false, NOW + 2)).toBe("left");
		expect(await setPlusOneMailingList(env.DB, result.ticketCode, true, NOW + 3)).toBe("not-found");

		expect((await entriesFor(ticket!.id)).map(({ at, actorId, action, subject, detail }) => ({ at, actorId, action, subject, detail }))).toEqual([
			{ at: NOW + 1, actorId: null, action: "ticket.mailing_list_changed", subject: "ticket", detail: { mailingList: true } },
			{ at: NOW + 2, actorId: null, action: "ticket.mailing_list_changed", subject: "ticket", detail: { mailingList: false } },
		]);
		expect((await listAudit(env.DB, { limit: 500 })).filter((e) => e.subject === "ticket" && e.at === NOW + 3)).toEqual([]);
	});

	it("lists newest first and pages back with `before`", async () => {
		const page = await listAudit(env.DB, { limit: 2 });
		const older = await listAudit(env.DB, { limit: 2, before: page[1].id });

		expect(page).toHaveLength(2);
		expect(page[0].id).toBeGreaterThan(page[1].id);
		expect(older[0].id).toBeLessThan(page[1].id);
	});
});
