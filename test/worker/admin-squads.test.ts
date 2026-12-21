import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listSquads, renameSquad } from "../../src/lib/admin/squads";
import { auditLabel, listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { HOLD_MS } from "../../src/lib/online/hold";
import { heldSquad, paidSquad, paySquad, squadForm } from "./squad-helpers";

// The Admin Squads list and Rename (docs/specs/squads.md, Design > Admin).
// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-20T12:00:00+01:00");
let admin: StaffMember;
let rep: StaffMember;

beforeAll(async () => {
	await addStaff(env.DB, { email: "squads-admin@example.test", name: "Squads Admin", role: "admin" }, NOW);
	await addStaff(env.DB, { email: "squads-rep@example.test", name: "Squads Rep", role: "rep" }, NOW);
	admin = (await findActiveStaff(env.DB, "squads-admin@example.test"))!;
	rep = (await findActiveStaff(env.DB, "squads-rep@example.test"))!;
});

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM squads"),
	]);
});

describe("the Admin Squads list", () => {
	it("shows each Squad's name, Lead, five members with their status, channel and paid time, newest first", async () => {
		const paid = await paidSquad(env.DB, squadForm("Yaba Runners", "Ada Lead"), NOW);
		const held = await heldSquad(env.DB, squadForm("Lekki Lions", "Kemi Lead"), NOW + 1);

		expect(await listSquads(env.DB)).toEqual([
			{
				id: held.squadId,
				name: "Lekki Lions",
				channel: "online",
				paidAt: null,
				nameShared: false,
				members: [
					{ registrationId: held.leadId, name: "Kemi Lead", status: "held", lead: true },
					{ registrationId: held.memberIds[1], name: "Bisi Two", status: "held", lead: false },
					{ registrationId: held.memberIds[2], name: "Chidi Three", status: "held", lead: false },
					{ registrationId: held.memberIds[3], name: "Dayo Four", status: "held", lead: false },
					{ registrationId: held.memberIds[4], name: "Efe Five", status: "held", lead: false },
				],
			},
			{
				id: paid.squadId,
				name: "Yaba Runners",
				channel: "online",
				paidAt: NOW,
				nameShared: false,
				members: [
					{ registrationId: paid.leadId, name: "Ada Lead", status: "paid", lead: true },
					{ registrationId: paid.memberIds[1], name: "Bisi Two", status: "paid", lead: false },
					{ registrationId: paid.memberIds[2], name: "Chidi Three", status: "paid", lead: false },
					{ registrationId: paid.memberIds[3], name: "Dayo Four", status: "paid", lead: false },
					{ registrationId: paid.memberIds[4], name: "Efe Five", status: "paid", lead: false },
				],
			},
		]);
	});

	it("flags a name shared by two paid Squads, as when a late payment comes in after another Squad took the name", async () => {
		const late = await heldSquad(env.DB, squadForm("Ikoyi Crew"), NOW);
		// The first Squad's Hold ends unpaid, so the name frees and another Squad takes it in another case.
		const prompt = await paidSquad(env.DB, squadForm("IKOYI CREW"), NOW + HOLD_MS);
		const other = await paidSquad(env.DB, squadForm("Surulere Stars"), NOW + HOLD_MS + 1);
		const shared = async () => Object.fromEntries((await listSquads(env.DB)).map((s) => [s.id, s.nameShared]));

		expect(await shared()).toEqual({ [late.squadId]: false, [prompt.squadId]: false, [other.squadId]: false });

		await paySquad(env.DB, late.squadId, NOW + HOLD_MS + 2);

		expect(await shared()).toEqual({ [late.squadId]: true, [prompt.squadId]: true, [other.squadId]: false });
	});
});

describe("renaming a Squad", () => {
	const nameOf = async (id: string) => (await listSquads(env.DB)).find((s) => s.id === id)?.name;

	it("changes the Squad's name and logs it against the Squad Lead's Registration", async () => {
		const squad = await paidSquad(env.DB, squadForm("Rude Name"), NOW);

		expect(await renameSquad(env.DB, squad.squadId, "  Yaba Runners  ", admin, NOW + 1)).toEqual({ ok: true, changed: true });

		expect(await nameOf(squad.squadId)).toBe("Yaba Runners");
		expect(await listAudit(env.DB)).toEqual([
			expect.objectContaining({
				actorId: admin.id,
				action: "squad.renamed",
				subject: "registration",
				subjectId: squad.leadId,
				detail: { from: "Rude Name", to: "Yaba Runners" },
			}),
		]);
		expect(auditLabel("squad.renamed")).toBe("Squad renamed");
	});

	it("refuses a name another paid or held Squad has in any case, writing and logging nothing", async () => {
		await paidSquad(env.DB, squadForm("Ọ̀ṣun Squad"), NOW);
		await heldSquad(env.DB, squadForm("Lekki Lions"), NOW + 1);
		const squad = await paidSquad(env.DB, squadForm("Rude Name"), NOW + 2);

		expect(await renameSquad(env.DB, squad.squadId, "Ọ̀ṢUN SQUAD", admin, NOW + 3)).toEqual({ ok: false, reason: "name-taken" });
		expect(await renameSquad(env.DB, squad.squadId, "lekki lions", admin, NOW + 3)).toEqual({ ok: false, reason: "name-taken" });

		expect(await nameOf(squad.squadId)).toBe("Rude Name");
		expect(await listAudit(env.DB)).toEqual([]);
	});

	it("takes a name whose Squad's Hold ended unpaid, and the Squad's own name in another case", async () => {
		await heldSquad(env.DB, squadForm("Lekki Lions"), NOW);
		const squad = await paidSquad(env.DB, squadForm("Rude Name"), NOW + 1);

		expect(await renameSquad(env.DB, squad.squadId, "LEKKI LIONS", admin, NOW + HOLD_MS)).toEqual({ ok: true, changed: true });
		expect(await renameSquad(env.DB, squad.squadId, "Lekki Lions", admin, NOW + HOLD_MS)).toEqual({ ok: true, changed: true });
		expect(await nameOf(squad.squadId)).toBe("Lekki Lions");
	});

	it("refuses anyone not an active Admin, an unknown Squad and a name not 1 to 30 letters", async () => {
		const squad = await paidSquad(env.DB, squadForm("Rude Name"), NOW);

		expect(await renameSquad(env.DB, squad.squadId, "By Rep", rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await renameSquad(env.DB, squad.squadId, "Forged", { ...rep, role: "admin" }, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await renameSquad(env.DB, crypto.randomUUID(), "Nobody", admin, NOW)).toEqual({ ok: false, reason: "not-found" });
		expect(await renameSquad(env.DB, squad.squadId, "   ", admin, NOW)).toEqual({ ok: false, reason: "invalid" });
		expect(await renameSquad(env.DB, squad.squadId, "A".repeat(31), admin, NOW)).toEqual({ ok: false, reason: "invalid" });

		expect(await nameOf(squad.squadId)).toBe("Rude Name");
		expect(await listAudit(env.DB)).toEqual([]);
	});

	it("lets only one of two Admins renaming two Squads to one name have it", async () => {
		const first = await paidSquad(env.DB, squadForm("First"), NOW);
		const second = await paidSquad(env.DB, squadForm("Second"), NOW);

		const results = await Promise.all([
			renameSquad(env.DB, first.squadId, "Lekki Lions", admin, NOW + 1),
			renameSquad(env.DB, second.squadId, "LEKKI LIONS", admin, NOW + 1),
		]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "name-taken" });
		expect((await listSquads(env.DB)).filter((s) => s.nameShared)).toEqual([]);
	});

	it("changes and logs nothing when the name is the same, spaces aside", async () => {
		const squad = await paidSquad(env.DB, squadForm("Yaba Runners"), NOW);

		expect(await renameSquad(env.DB, squad.squadId, " Yaba Runners ", admin, NOW + 1)).toEqual({ ok: true, changed: false });
		expect(await listAudit(env.DB)).toEqual([]);
		// Capitals alone are a change, and the Squad's own name is no clash.
		expect(await renameSquad(env.DB, squad.squadId, "YABA RUNNERS", admin, NOW + 1)).toEqual({ ok: true, changed: true });
	});
});
