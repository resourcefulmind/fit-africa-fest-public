import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { createHold } from "../../src/lib/online/hold";
import {
	promoterCodeFrom,
	createPromoter,
	promoterInvite,
	renewPromoterLink,
	updatePromoter,
	type PromoterInput,
	type PromoterUpdate,
} from "../../src/lib/promoters/promoters";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";

const NOW = Date.parse("2026-11-12T10:00:00+01:00");
const END = Date.parse("2026-12-04T23:59:00+01:00");
let n = 0;
let admin: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM promoters"),
	]);
	const email = `promoter-admin-${++n}@example.test`;
	await addStaff(env.DB, { email, name: `Promoter Admin ${n}`, role: "admin" }, NOW);
	admin = (await findActiveStaff(env.DB, email))!;
});

const input = (overrides: Partial<PromoterInput> = {}): PromoterInput => ({
	name: "Ekorun Run Club",
	code: "",
	percent: 10,
	maxRegistrations: 20,
	endsAt: END,
	contactName: "Tunde Ekorun",
	contactPhone: "0803 000 0200",
	notes: "",
	...overrides,
});

describe("promoterCodeFrom", () => {
	it("keeps letters and digits in capitals, at most 12", () => {
		expect(promoterCodeFrom("Ekorun Run Club")).toBe("EKORUNRUNCLU");
		expect(promoterCodeFrom("FitFam 360!")).toBe("FITFAM360");
		expect(promoterCodeFrom("  yaba walkers ")).toBe("YABAWALKERS");
		expect(promoterCodeFrom("Àjọ Fitness")).toBe("AJOFITNESS");
	});
});

describe("createPromoter", () => {
	it("makes the code from the name, stores the contact, and logs it with no contact details", async () => {
		const result = await createPromoter(env.DB, input(), admin.id, NOW);

		expect(result).toMatchObject({ ok: true, code: "EKORUNRUNCLU" });
		const row = await env.DB.prepare("SELECT * FROM promoters").first<Record<string, unknown>>();
		expect(row).toMatchObject({
			name: "Ekorun Run Club",
			code: "EKORUNRUNCLU",
			percent: 10,
			max_registrations: 20,
			ends_at: END,
			active: 1,
			contact_name: "Tunde Ekorun",
			contact_phone: "2348030000200",
			notes: null,
		});
		expect(String(row?.view_token).length).toBeGreaterThanOrEqual(32);
		const log = await env.DB.prepare("SELECT actor_id AS actorId, action, subject_type AS subject, detail FROM audit_log WHERE subject_type = 'promoter'").first<{
			actorId: number;
			action: string;
			subject: string;
			detail: string;
		}>();
		expect(log).toMatchObject({ actorId: admin.id, action: "promoter.created", subject: "promoter" });
		expect(log?.detail).not.toContain("Tunde");
		expect(log?.detail).not.toContain("2348030000200");
	});

	it("uses a shortened code typed in any case, and numbers a code that is taken", async () => {
		expect(await createPromoter(env.DB, input({ code: "ekorun" }), admin.id, NOW)).toMatchObject({ ok: true, code: "EKORUN" });
		expect(await createPromoter(env.DB, input({ name: "Ekorun Lekki", code: "EKORUN" }), admin.id, NOW)).toMatchObject({
			ok: true,
			code: "EKORUN2",
		});
		expect(await createPromoter(env.DB, input({ name: "Ekorun Ikeja", code: "Ekorun" }), admin.id, NOW)).toMatchObject({
			ok: true,
			code: "EKORUN3",
		});
	});

	it("numbers a 12-character code by shortening it", async () => {
		await createPromoter(env.DB, input(), admin.id, NOW);
		expect(await createPromoter(env.DB, input(), admin.id, NOW)).toMatchObject({ ok: true, code: "EKORUNRUNCL2" });
	});

	it("refuses a percentage outside 1 to 50, a limit under 1, a missing name and a bad phone, writing nothing", async () => {
		const result = await createPromoter(
			env.DB,
			input({ name: "  ", code: "EKORUN", percent: 60, maxRegistrations: 0, contactPhone: "12" }),
			admin.id,
			NOW,
		);

		expect(result).toEqual({ ok: false, reason: "invalid", fields: ["name", "percent", "maxRegistrations", "contactPhone"] });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM promoters").first("n")).toBe(0);
		expect(await createPromoter(env.DB, input({ percent: 0 }), admin.id, NOW)).toMatchObject({ fields: ["percent"] });
		expect(await createPromoter(env.DB, input({ percent: 12.5 }), admin.id, NOW)).toMatchObject({ fields: ["percent"] });
	});

	it("refuses a code with nothing usable in it", async () => {
		expect(await createPromoter(env.DB, input({ name: "!!!", code: "" }), admin.id, NOW)).toMatchObject({
			ok: false,
			fields: ["code"],
		});
		expect(await createPromoter(env.DB, input({ code: "A" }), admin.id, NOW)).toMatchObject({ ok: false, fields: ["code"] });
	});
});

describe("updatePromoter", () => {
	async function promoterWithSales(sales: number) {
		const created = await createPromoter(env.DB, input({ code: `SOLD${sales}${n}` }), admin.id, NOW);
		if (!created.ok) throw new Error("setup");
		const email = `promoter-rep-${++n}@example.test`;
		await addStaff(env.DB, { email, name: "Promoter Rep", role: "rep" }, NOW);
		const rep = (await findActiveStaff(env.DB, email))!;
		for (let i = 0; i < sales; i++) {
			const sale = await recordAssistedSale(
				env.DB,
				{ saleId: crypto.randomUUID(), repId: rep.id, name: "Code Guest", phone: `0803 000 07${String(i).padStart(2, "0")}`, email: "", payment: "cash", note: "", mailingList: false, code: created.code },
				NOW,
			);
			if (!sale.ok) throw new Error(`setup: ${sale.reason}`);
		}
		return created;
	}

	const update = (overrides: Partial<PromoterUpdate> = {}): PromoterUpdate => ({
		name: "Ekorun Run Club",
		percent: 10,
		maxRegistrations: 20,
		endsAt: END,
		active: true,
		contactName: "Tunde Ekorun",
		contactPhone: "0803 000 0200",
		notes: "",
		...overrides,
	});

	const stored = (id: number) =>
		env.DB.prepare("SELECT percent, max_registrations AS max, ends_at AS endsAt, active, notes FROM promoters WHERE id = ?1").bind(id).first();

	it("changes anything before the first paid sale, and logs it", async () => {
		const promoter = await promoterWithSales(0);

		expect(await updatePromoter(env.DB, promoter.id, update({ percent: 15, maxRegistrations: 5, notes: "Gold tier" }), admin.id, NOW)).toEqual({ ok: true });
		expect(await stored(promoter.id)).toEqual({ percent: 15, max: 5, endsAt: END, active: 1, notes: "Gold tier" });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'promoter.changed'").first("n")).toBe(1);
	});

	it("fixes the percentage once the code has a paid sale, but still moves the limit and end date", async () => {
		const promoter = await promoterWithSales(2);

		expect(await updatePromoter(env.DB, promoter.id, update({ percent: 20 }), admin.id, NOW)).toEqual({ ok: false, reason: "percent-fixed" });
		expect(await updatePromoter(env.DB, promoter.id, update({ maxRegistrations: 2, endsAt: END - 1000 }), admin.id, NOW)).toEqual({ ok: true });
		expect(await stored(promoter.id)).toMatchObject({ percent: 10, max: 2, endsAt: END - 1000 });
	});

	it("fixes the percentage while a Hold made at it can still be paid, even before any sale", async () => {
		const promoter = await promoterWithSales(0);
		const hold = await createHold(
			env.DB,
			{ name: "Holding", phone: "0803 000 0791", email: "holding@example.test", mailingList: false, plusOne: null, code: promoter.code },
			NOW,
		);
		expect(hold.ok).toBe(true);

		expect(await updatePromoter(env.DB, promoter.id, update({ percent: 20 }), admin.id, NOW)).toEqual({ ok: false, reason: "percent-fixed" });
		// An hour later the Hold has expired, but a late payment would still be honoured at 10%.
		expect(await updatePromoter(env.DB, promoter.id, update({ percent: 20 }), admin.id, NOW + 3_600_000)).toEqual({ ok: false, reason: "percent-fixed" });
	});

	it("refuses a limit below the paid sales on the code", async () => {
		const promoter = await promoterWithSales(2);

		expect(await updatePromoter(env.DB, promoter.id, update({ maxRegistrations: 1 }), admin.id, NOW)).toEqual({
			ok: false,
			reason: "limit-below-sold",
			sold: 2,
		});
		expect(await stored(promoter.id)).toMatchObject({ max: 20 });
	});

	it("switches a code off, which stops it working at once", async () => {
		const promoter = await promoterWithSales(0);

		await updatePromoter(env.DB, promoter.id, update({ active: false }), admin.id, NOW);

		expect(
			await createHold(env.DB, { name: "Late", phone: "0803 000 0790", email: "late@example.test", mailingList: false, plusOne: null, code: promoter.code }, NOW),
		).toEqual({ ok: false, reason: "code-ended" });
	});

	it("refuses an unknown Promoter and bad values", async () => {
		expect(await updatePromoter(env.DB, 999_999, update(), admin.id, NOW)).toEqual({ ok: false, reason: "not-found" });
		const promoter = await promoterWithSales(0);
		expect(await updatePromoter(env.DB, promoter.id, update({ percent: 51, name: "" }), admin.id, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["name", "percent"],
		});
	});
});

describe("promoterInvite", () => {
	it("names the Promoter behind a link's code, in any case, while it works and after it ends", async () => {
		await createPromoter(env.DB, input({ code: "INVITE" }), admin.id, NOW);
		await createPromoter(env.DB, input({ name: "Ended Club", code: "GONE", endsAt: NOW }), admin.id, NOW);

		expect(await promoterInvite(env.DB, " invite ", NOW)).toEqual({ name: "Ekorun Run Club", code: "INVITE", usable: true });
		expect(await promoterInvite(env.DB, "GONE", NOW)).toEqual({ name: "Ended Club", code: "GONE", usable: false });
		expect(await promoterInvite(env.DB, "NOSUCH", NOW)).toBeNull();
		expect(await promoterInvite(env.DB, null, NOW)).toBeNull();
	});
});

describe("renewPromoterLink", () => {
	it("gives the Promoter a new private link token and logs it", async () => {
		const created = await createPromoter(env.DB, input(), admin.id, NOW);
		if (!created.ok) throw new Error("setup");
		const token = () => env.DB.prepare("SELECT view_token FROM promoters WHERE id = ?1").bind(created.id).first<string>("view_token");
		const before = await token();

		expect(await renewPromoterLink(env.DB, created.id, admin.id, NOW)).toEqual({ ok: true });
		expect(await token()).not.toBe(before);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'promoter.link_renewed'").first("n")).toBe(1);
	});
});
