import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { getSettings } from "../../src/lib/settings";
import { saveSettings, settingsForm, type SettingsForm } from "../../src/lib/admin/settings";
import { saveSquadSettings, squadSettingsForm, type SquadSettingsForm } from "../../src/lib/squads/settings";

// This file owns its D1 (storage is isolated per test file), so it may reset
// the settings row and clear registrations between tests.
const NOW = Date.parse("2026-10-20T10:00:00+01:00");
let admin: StaffMember;
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare(
			`UPDATE settings SET price_kobo = 6000000, capacity = 200, price_frozen = 0,
			        change_deadline_at = 1795906800000, sales_open_at = 1793487600000,
			        squad_price_kobo = 20000000, squads_on = 0, squads_end_at = 1796252340000, squad_price_frozen = 0 WHERE id = 1`,
		),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "settings-admin@example.test", name: "Settings Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "settings-rep@example.test", name: "Settings Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "settings-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "settings-rep@example.test"))!;
	}
});

const sale = (overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId: rep.id,
	name: "Settings Guest",
	phone: "0803 000 0031",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

describe("the price freeze", () => {
	it("starts unfrozen and freezes with the first paid Assisted Sale", async () => {
		expect((await getSettings(env.DB)).priceFrozen).toBe(false);

		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(true);

		expect((await getSettings(env.DB)).priceFrozen).toBe(true);
	});

	it("stays unfrozen when the sale is refused", async () => {
		await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();
		await recordAssistedSale(env.DB, sale(), NOW);
		await env.DB.prepare("UPDATE settings SET price_frozen = 0 WHERE id = 1").run();

		expect((await recordAssistedSale(env.DB, sale(), NOW)).ok).toBe(false);

		expect((await getSettings(env.DB)).priceFrozen).toBe(false);
	});

	it("is logged once, naming the Rep whose sale froze it", async () => {
		await recordAssistedSale(env.DB, sale(), NOW);
		await recordAssistedSale(env.DB, sale(), NOW + 1);

		const entries = (await listAudit(env.DB, { limit: 50 })).filter((e) => e.action === "settings.price_frozen");
		expect(entries).toEqual([expect.objectContaining({ at: NOW, actorId: rep.id, subject: "setting", subjectId: "price_kobo" })]);
	});
});

const form = (overrides: Partial<SettingsForm> = {}): SettingsForm => ({
	price: "60,000",
	capacity: "200",
	lastChangeDay: "2026-11-28",
	salesOpen: "2026-11-01T00:00",
	...overrides,
});

describe("saving the settings", () => {
	it("saves the price, capacity, Change Deadline and sales opening time, read as Lagos time", async () => {
		const result = await saveSettings(
			env.DB,
			form({ price: "₦55,000", capacity: "180", lastChangeDay: "2026-11-27", salesOpen: "2026-10-25T09:30" }),
			admin,
			NOW,
		);

		expect(result).toEqual({ ok: true, changed: ["price", "capacity", "lastChangeDay", "salesOpen"] });
		expect(await getSettings(env.DB)).toMatchObject({
			priceKobo: 5_500_000,
			capacity: 180,
			// Changes stay open through 23:59 WAT on the last day.
			changeDeadlineAt: Date.parse("2026-11-28T00:00:00+01:00"),
			salesOpenAt: Date.parse("2026-10-25T09:30:00+01:00"),
		});
	});

	it("shows the stored settings back as the form's Lagos values", async () => {
		expect(settingsForm(await getSettings(env.DB))).toEqual({
			price: "60000",
			capacity: "200",
			lastChangeDay: "2026-11-28",
			salesOpen: "2026-11-01T00:00",
		});
	});

	it("logs each changed setting once, naming the Admin, and nothing for an unchanged save", async () => {
		await saveSettings(env.DB, form(), admin, NOW);
		await saveSettings(env.DB, form({ capacity: "190" }), admin, NOW + 1);
		await saveSettings(
			env.DB,
			form({ capacity: "190", price: "55,000", lastChangeDay: "2026-11-27", salesOpen: "2026-11-02T08:00" }),
			admin,
			NOW + 2,
		);

		const entries = (await listAudit(env.DB, { limit: 50 })).filter((e) => e.subject === "setting").reverse();
		expect(entries).toEqual([
			expect.objectContaining({
				at: NOW + 1,
				actorId: admin.id,
				action: "settings.changed",
				subject: "setting",
				subjectId: "capacity",
				detail: { from: 200, to: 190 },
			}),
			expect.objectContaining({ subjectId: "price_kobo", detail: { fromKobo: 6_000_000, toKobo: 5_500_000 } }),
			expect.objectContaining({
				subjectId: "change_deadline_at",
				detail: { lastDayFrom: "2026-11-28", lastDayTo: "2026-11-27" },
			}),
			expect.objectContaining({ subjectId: "sales_open_at", detail: { from: "2026-11-01T00:00", to: "2026-11-02T08:00" } }),
		]);
	});

	it("refuses a new price once a Registration is paid, and changes nothing else in that save", async () => {
		await recordAssistedSale(env.DB, sale(), NOW);

		const result = await saveSettings(env.DB, form({ price: "50,000", capacity: "150" }), admin, NOW + 1);

		expect(result).toEqual({ ok: false, reason: "price-frozen" });
		expect(await getSettings(env.DB)).toMatchObject({ priceKobo: 6_000_000, capacity: 200 });
	});

	it("still saves the other settings after the freeze when the price is left as it is", async () => {
		await recordAssistedSale(env.DB, sale(), NOW);

		expect(await saveSettings(env.DB, form({ capacity: "210" }), admin, NOW + 1)).toEqual({
			ok: true,
			changed: ["capacity"],
		});
	});

	it("refuses a capacity below the Places already taken", async () => {
		await recordAssistedSale(env.DB, sale({ plusOne: { name: "Settings Plus", phone: "0803 000 0032", email: "" } }), NOW);

		expect(await saveSettings(env.DB, form({ capacity: "1" }), admin, NOW + 1)).toEqual({
			ok: false,
			reason: "capacity-below-taken",
			placesTaken: 2,
		});
		expect(await saveSettings(env.DB, form({ capacity: "2" }), admin, NOW + 1)).toEqual({ ok: true, changed: ["capacity"] });
	});

	it("names every field it cannot read", async () => {
		expect(
			await saveSettings(
				env.DB,
				{ price: "60.000.00", capacity: "0", lastChangeDay: "2026-02-30", salesOpen: "tomorrow" },
				admin,
				NOW,
			),
		).toEqual({ ok: false, reason: "invalid", fields: ["price", "capacity", "lastChangeDay", "salesOpen"] });
		expect(await saveSettings(env.DB, form({ price: "0", capacity: "12.5" }), admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["price", "capacity"],
		});
	});

	it("refuses anyone who is not an active Admin, even past the route guard", async () => {
		expect(await saveSettings(env.DB, form({ capacity: "10" }), rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		// A forged role on the object is not enough: the database decides.
		expect(await saveSettings(env.DB, form({ capacity: "10" }), { ...rep, role: "admin" }, NOW)).toEqual({
			ok: false,
			reason: "forbidden",
		});
		expect((await getSettings(env.DB)).capacity).toBe(200);
	});
});

describe("refusing a Ticket price the Squad price cannot sit under", () => {
	it("refuses a Ticket price below a fifth of the Squad price, and changes nothing else in that save", async () => {
		expect(await saveSettings(env.DB, form({ price: "39,000", capacity: "150" }), admin, NOW)).toEqual({
			ok: false,
			reason: "below-squad-share",
		});
		expect(await getSettings(env.DB)).toMatchObject({ priceKobo: 6_000_000, capacity: 200 });
		expect(await saveSettings(env.DB, form({ price: "40,000" }), admin, NOW)).toEqual({ ok: true, changed: ["price"] });
	});
});

const squadForm = (overrides: Partial<SquadSettingsForm> = {}): SquadSettingsForm => ({
	squadPrice: "200,000",
	squadsOn: false,
	squadsEnd: "2026-12-02T23:59",
	...overrides,
});

describe("saving the Squad settings", () => {
	it("saves the Squad price, the switch and the end, read as Lagos time", async () => {
		const result = await saveSquadSettings(
			env.DB,
			squadForm({ squadPrice: "₦180,000", squadsOn: true, squadsEnd: "2026-12-01T18:00" }),
			admin,
			NOW,
		);

		expect(result).toEqual({ ok: true, changed: ["squadPrice", "squadsOn", "squadsEnd"] });
		expect(await getSettings(env.DB)).toMatchObject({
			squadPriceKobo: 18_000_000,
			squadsOn: true,
			squadsEndAt: Date.parse("2026-12-01T18:00:00+01:00"),
		});
	});

	it("shows the stored Squad settings back as the form's Lagos values", async () => {
		expect(squadSettingsForm(await getSettings(env.DB))).toEqual({
			squadPrice: "200000",
			squadsOn: false,
			squadsEnd: "2026-12-02T23:59",
		});
	});

	it("logs each changed Squad setting once, naming the Admin, and nothing for an unchanged save", async () => {
		await saveSquadSettings(env.DB, squadForm(), admin, NOW);
		await saveSquadSettings(env.DB, squadForm({ squadsOn: true }), admin, NOW + 1);
		await saveSquadSettings(env.DB, squadForm({ squadsOn: true, squadPrice: "190,000", squadsEnd: "2026-12-01T23:59" }), admin, NOW + 2);

		const entries = (await listAudit(env.DB, { limit: 50 })).filter((e) => e.subject === "setting").reverse();
		expect(entries).toEqual([
			expect.objectContaining({
				at: NOW + 1,
				actorId: admin.id,
				action: "settings.changed",
				subjectId: "squads_on",
				detail: { from: false, to: true },
			}),
			expect.objectContaining({ subjectId: "squad_price_kobo", detail: { fromKobo: 20_000_000, toKobo: 19_000_000 } }),
			expect.objectContaining({ subjectId: "squads_end_at", detail: { from: "2026-12-02T23:59", to: "2026-12-01T23:59" } }),
		]);
	});

	it("refuses a Squad price that is not whole naira, not divisible by 5, nothing, or more than five Tickets", async () => {
		for (const squadPrice of ["200,000.50", "200,001", "0", "300,005", "lots"]) {
			expect(await saveSquadSettings(env.DB, squadForm({ squadPrice, squadsOn: true }), admin, NOW)).toEqual({
				ok: false,
				reason: "invalid",
				fields: ["squadPrice"],
			});
		}
		// Five Tickets at ₦60,000 is the most a Squad can cost.
		expect(await saveSquadSettings(env.DB, squadForm({ squadPrice: "300,000" }), admin, NOW)).toEqual({
			ok: true,
			changed: ["squadPrice"],
		});
		expect((await getSettings(env.DB)).squadsOn).toBe(false);
	});

	it("names an end it cannot read", async () => {
		expect(await saveSquadSettings(env.DB, squadForm({ squadPrice: "1", squadsEnd: "soon" }), admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["squadPrice", "squadsEnd"],
		});
	});

	it("refuses a new Squad price once a Squad is paid, and changes nothing else in that save", async () => {
		await env.DB.prepare("UPDATE settings SET squad_price_frozen = 1 WHERE id = 1").run();

		expect(await saveSquadSettings(env.DB, squadForm({ squadPrice: "150,000", squadsOn: true }), admin, NOW)).toEqual({
			ok: false,
			reason: "squad-price-frozen",
		});
		expect(await getSettings(env.DB)).toMatchObject({ squadPriceKobo: 20_000_000, squadsOn: false });
		expect(await saveSquadSettings(env.DB, squadForm({ squadsOn: true }), admin, NOW)).toEqual({ ok: true, changed: ["squadsOn"] });
	});

	it("refuses anyone who is not an active Admin, even past the route guard", async () => {
		expect(await saveSquadSettings(env.DB, squadForm({ squadsOn: true }), rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await saveSquadSettings(env.DB, squadForm({ squadsOn: true }), { ...rep, role: "admin" }, NOW)).toEqual({
			ok: false,
			reason: "forbidden",
		});
		expect((await getSettings(env.DB)).squadsOn).toBe(false);
	});

	it("is held to the same rules by the database itself", async () => {
		const set = (kobo: number) => env.DB.prepare("UPDATE settings SET squad_price_kobo = ?1 WHERE id = 1").bind(kobo).run();
		await expect(set(20_000_100)).rejects.toThrow(/CHECK constraint failed/);
		await expect(set(30_000_500)).rejects.toThrow(/CHECK constraint failed/);
		await expect(set(0)).rejects.toThrow(/CHECK constraint failed/);
		await expect(set(30_000_000)).resolves.toBeDefined();
	});
});
