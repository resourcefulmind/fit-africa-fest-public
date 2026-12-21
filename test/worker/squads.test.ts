import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { HOLD_MS } from "../../src/lib/online/hold";
import { placesLeft } from "../../src/lib/sales/places";
import type { Settings } from "../../src/lib/settings";
import { squadsOpen } from "../../src/lib/squads/open";
import { createSquadHold } from "../../src/lib/squads/hold";
import { readSquad, type SquadInput } from "../../src/lib/squads/squad";

// Squads (docs/specs/squads.md). Their migrated settings are checked in settings.test.ts.

describe("whether Squads are open", () => {
	const SALES_OPEN = Date.parse("2026-11-01T00:00:00+01:00");
	const END = Date.parse("2026-12-02T23:59:00+01:00");
	const settings = (overrides: Partial<Settings> = {}): Settings => ({
		priceKobo: 5_000_000,
		capacity: 200,
		roomBlock: null,
		roomPriceKobo: null,
		roomCutoffAt: null,
		changeDeadlineAt: Date.parse("2026-11-29T00:00:00+01:00"),
		salesOpenAt: SALES_OPEN,
		priceFrozen: true,
		squadPriceKobo: 20_000_000,
		squadsOn: true,
		squadsEndAt: END,
		squadPriceFrozen: false,
		...overrides,
	});
	const MID = Date.parse("2026-11-20T12:00:00+01:00");

	it("are open while switched on, after online sales open and before their end", () => {
		expect(squadsOpen(settings(), MID)).toBe(true);
		expect(squadsOpen(settings(), END - 1)).toBe(true);
	});

	it("are closed while switched off", () => {
		expect(squadsOpen(settings({ squadsOn: false }), MID)).toBe(false);
	});

	it("are closed from their end on", () => {
		expect(squadsOpen(settings(), END)).toBe(false);
	});

	it("are closed before online sales open", () => {
		expect(squadsOpen(settings(), SALES_OPEN - 1)).toBe(false);
	});
});

const squadInput = (overrides: Partial<SquadInput> = {}): SquadInput => ({
	squadName: "Yaba Runners",
	lead: { name: "Ada Lead", phone: "0803 000 0001", email: "ada@example.test", mailingList: false },
	members: [
		{ name: "Bisi Two", phone: "0803 000 0002", email: "" },
		{ name: "Chidi Three", phone: "0803 000 0003", email: "" },
		{ name: "Dayo Four", phone: "0803 000 0004", email: "" },
		{ name: "Efe Five", phone: "0803 000 0005", email: "" },
	],
	...overrides,
});

describe("reading the Squad form", () => {
	it("cleans the Squad name, the Lead and the four members, keeping members' emails optional", () => {
		const read = readSquad(
			squadInput({
				squadName: "  Ọ̀ṣun Squad  ",
				lead: { name: " Ada Lead ", phone: "0803 000 0001", email: " Ada@Example.TEST ", mailingList: true },
				members: [
					{ name: "Bisi Two", phone: "0803 000 0002", email: " Bisi@Example.TEST " },
					{ name: "Chidi Three", phone: "0803 000 0003", email: "" },
					{ name: "Dayo Four", phone: "0803 000 0004", email: "" },
					{ name: "Efe Five", phone: "0803 000 0005", email: "" },
				],
			}),
		);

		expect(read).toEqual({
			ok: true,
			squadName: "Ọ̀ṣun Squad".normalize("NFC"),
			nameKey: "ọ̀ṣun squad".normalize("NFC"),
			lead: { name: "Ada Lead", phone: "2348030000001", email: "ada@example.test", mailingList: true },
			members: [
				{ name: "Bisi Two", phone: "2348030000002", email: "bisi@example.test" },
				{ name: "Chidi Three", phone: "2348030000003", email: null },
				{ name: "Dayo Four", phone: "2348030000004", email: null },
				{ name: "Efe Five", phone: "2348030000005", email: null },
			],
		});
	});

	it("gives a name typed in another case or form the same key", () => {
		const upper = readSquad(squadInput({ squadName: "Ọ̀ṢUN SQUAD" }));
		const decomposed = readSquad(squadInput({ squadName: "ọ̀ṣun squad".normalize("NFD") }));
		expect(upper.ok && decomposed.ok && upper.nameKey === decomposed.nameKey).toBe(true);
	});

	it("allows the same phone more than once", () => {
		const shared = "0803 000 0001";
		const read = readSquad(
			squadInput({
				members: [
					{ name: "Bisi Two", phone: shared, email: "" },
					{ name: "Chidi Three", phone: shared, email: "" },
					{ name: "Dayo Four", phone: "0803 000 0004", email: "" },
					{ name: "Efe Five", phone: "0803 000 0005", email: "" },
				],
			}),
		);
		expect(read.ok).toBe(true);
	});

	it("takes a Squad name of 1 to 30 characters, counting each letter once", () => {
		expect(readSquad(squadInput({ squadName: "A" })).ok).toBe(true);
		expect(readSquad(squadInput({ squadName: "ẹ".repeat(30) })).ok).toBe(true);
		expect(readSquad(squadInput({ squadName: "A".repeat(31) }))).toEqual({ ok: false, fields: ["squadName"] });
		expect(readSquad(squadInput({ squadName: "   " }))).toEqual({ ok: false, fields: ["squadName"] });
	});

	it("names every field to fix, in form order", () => {
		const read = readSquad(
			squadInput({
				squadName: "",
				lead: { name: "", phone: "123", email: "not-an-email", mailingList: false },
				members: [
					{ name: "Bisi Two", phone: "0803 000 0002", email: "" },
					{ name: "", phone: "0803 000 0003", email: "" },
					{ name: "Dayo Four", phone: "nope", email: "bad@" },
					{ name: "Efe Five", phone: "0803 000 0005", email: "" },
				],
			}),
		);
		expect(read).toEqual({
			ok: false,
			fields: ["squadName", "name", "phone", "email", "member3Name", "member4Phone", "member4Email"],
		});
	});

	it("needs exactly four members besides the Lead", () => {
		expect(() => readSquad(squadInput({ members: squadInput().members.slice(0, 3) }))).toThrow();
	});
});

describe("the Squad tables", () => {
	it("let Registrations and then Squads be deleted once a Squad has a Lead", async () => {
		const squad = crypto.randomUUID();
		const lead = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare(`INSERT INTO squads (id, name, name_key, channel, created_at) VALUES (?1, 'Yaba Runners', 'yaba runners', 'online', 1)`).bind(squad),
			env.DB.prepare(
				`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, amount_due, hold_expires_at, created_at, squad_id)
				 VALUES (?1, 'held', 'online', 'Lead', '2348030000001', 4000000, 2, 1, ?2)`,
			).bind(lead, squad),
			env.DB.prepare(`UPDATE squads SET lead_registration_id = ?2 WHERE id = ?1`).bind(squad, lead),
		]);

		await env.DB.batch([env.DB.prepare("DELETE FROM registrations"), env.DB.prepare("DELETE FROM squads")]);

		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM squads").first<number>("n")).toBe(0);
	});
});

describe("starting a Squad", () => {
	const NOW = Date.parse("2026-11-20T12:00:00+01:00");
	const END = Date.parse("2026-12-02T23:59:00+01:00");
	let n = 0;

	beforeEach(async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM payments"),
			env.DB.prepare("DELETE FROM payment_attempts"),
			env.DB.prepare("DELETE FROM tickets"),
			env.DB.prepare("DELETE FROM registrations"),
			env.DB.prepare("DELETE FROM squads"),
			env.DB.prepare(
				`UPDATE settings SET capacity = 200, price_kobo = 5000000, squad_price_kobo = 20000000, squads_on = 1,
				        squads_end_at = ?1, sales_open_at = ?2 WHERE id = 1`,
			).bind(END, Date.parse("2026-11-01T00:00:00+01:00")),
		]);
	});

	const setCapacity = (capacity: number) => env.DB.prepare("UPDATE settings SET capacity = ?1 WHERE id = 1").bind(capacity).run();
	const count = async (table: "registrations" | "squads") =>
		(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>("n")) ?? 0;
	/** Another Squad's form: its own name and phones. */
	const another = (squadName: string) => {
		const p = () => `0803 400 ${String(++n).padStart(4, "0")}`;
		return squadInput({
			squadName,
			lead: { name: "Other Lead", phone: p(), email: `lead-${n}@example.test`, mailingList: false },
			members: [1, 2, 3, 4].map((i) => ({ name: `Other ${i}`, phone: p(), email: "" })),
		});
	};

	it("holds five Places for 30 minutes as five held Registrations at the Squad share, with no Plus-One, room or code", async () => {
		const result = await createSquadHold(
			env.DB,
			squadInput({
				lead: { name: "Ada Lead", phone: "0803 000 0001", email: "Ada@Example.TEST", mailingList: true },
				members: [
					{ name: "Bisi Two", phone: "0803 000 0002", email: "bisi@example.test" },
					{ name: "Chidi Three", phone: "0803 000 0001", email: "" },
					{ name: "Dayo Four", phone: "0803 000 0004", email: "" },
					{ name: "Efe Five", phone: "0803 000 0005", email: "" },
				],
			}),
			NOW,
		);

		expect(result).toMatchObject({ ok: true, amountKobo: 20_000_000, holdExpiresAt: NOW + HOLD_MS, email: "ada@example.test" });
		if (!result.ok) return;
		const squad = await env.DB.prepare("SELECT name, name_key AS nameKey, lead_registration_id AS lead, channel FROM squads WHERE id = ?1")
			.bind(result.squadId)
			.first();
		expect(squad).toEqual({ name: "Yaba Runners", nameKey: "yaba runners", lead: result.registrationId, channel: "online" });

		const { results } = await env.DB.prepare(
			`SELECT id, status, channel, guest_name AS name, guest_phone AS phone, guest_email AS email, amount_due AS due,
			        ticket_kobo AS ticket, discount_kobo AS discount, promoter_id AS promoter, has_plus_one AS plusOne,
			        has_room AS room, hold_expires_at AS expires, mailing_list AS mailingList, squad_id AS squad
			   FROM registrations ORDER BY rowid`,
		).all<Record<string, unknown>>();
		const same = { status: "held", channel: "online", due: 4_000_000, ticket: 4_000_000, discount: 0, promoter: null, plusOne: 0, room: 0, expires: NOW + HOLD_MS, squad: result.squadId };
		expect(results).toEqual([
			{ ...same, id: result.registrationId, name: "Ada Lead", phone: "2348030000001", email: "ada@example.test", mailingList: 1 },
			{ ...same, id: expect.any(String), name: "Bisi Two", phone: "2348030000002", email: "bisi@example.test", mailingList: 0 },
			{ ...same, id: expect.any(String), name: "Chidi Three", phone: "2348030000001", email: null, mailingList: 0 },
			{ ...same, id: expect.any(String), name: "Dayo Four", phone: "2348030000004", email: null, mailingList: 0 },
			{ ...same, id: expect.any(String), name: "Efe Five", phone: "2348030000005", email: null, mailingList: 0 },
		]);
		expect(await placesLeft(env.DB, NOW)).toBe(195);
	});

	it("takes no Promoter Code, whatever is posted", async () => {
		const result = await createSquadHold(env.DB, { ...squadInput(), code: "YABA10" } as SquadInput, NOW);
		expect(result).toMatchObject({ ok: true, amountKobo: 20_000_000 });
	});

	it.each([
		["switched off", "UPDATE settings SET squads_on = 0 WHERE id = 1", NOW],
		["at their end", null, END],
		["before online sales open", "UPDATE settings SET sales_open_at = ?1 WHERE id = 1", NOW],
	])("refuses a Squad, writing nothing, when Squads are %s", async (_, sql, now) => {
		if (sql) await env.DB.prepare(sql.replace("?1", String(NOW + 1))).run();
		expect(await createSquadHold(env.DB, squadInput(), now)).toEqual({ ok: false, reason: "squads-closed" });
		expect(await count("squads")).toBe(0);
		expect(await count("registrations")).toBe(0);
	});

	it("refuses a name a held Squad has in another case, and frees it once that Hold has ended", async () => {
		expect((await createSquadHold(env.DB, another("Ọ̀ṣun Squad"), NOW)).ok).toBe(true);

		expect(await createSquadHold(env.DB, another("Ọ̀ṢUN SQUAD"), NOW + 1)).toEqual({ ok: false, reason: "name-taken" });
		expect(await count("squads")).toBe(1);
		expect((await createSquadHold(env.DB, another("ọ̀ṣun squad"), NOW + HOLD_MS)).ok).toBe(true);
	});

	it("refuses a name a paid Squad has, after its Hold time", async () => {
		const first = await createSquadHold(env.DB, another("Yaba Runners"), NOW);
		if (!first.ok) throw new Error("setup");
		await env.DB.prepare("UPDATE registrations SET status = 'paid', paid_at = ?1 WHERE squad_id = ?2").bind(NOW, first.squadId).run();

		expect(await createSquadHold(env.DB, another("YABA RUNNERS"), NOW + 2 * HOLD_MS)).toEqual({ ok: false, reason: "name-taken" });
	});

	it("refuses a Squad when fewer than 5 Places are left, saying how many", async () => {
		await setCapacity(4);
		expect(await createSquadHold(env.DB, squadInput(), NOW)).toEqual({ ok: false, reason: "sold-out", placesLeft: 4 });
		expect(await count("registrations")).toBe(0);
	});

	it("refuses a Squad whose payment would pass the Paystack limit", async () => {
		// One Squad with its fee is ₦202,150; ₦8,000,000 less ₦202,149 is already verified.
		const id = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due, paystack_reference, paid_at, created_at)
				 VALUES (?1, 'paid', 'online', 'Earlier', '2348039999999', 'e@example.test', 1, ?2, ?3, ?3)`,
			).bind(id, `ffa-${id}-1`, NOW - 1),
			env.DB.prepare(`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, created_at) VALUES (?1, ?2, 1, 1, ?3)`).bind(`ffa-${id}-1`, id, NOW - 1),
			env.DB.prepare(
				`INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, verified_at, raw) VALUES (?1, ?2, ?3, 'NGN', 'card', ?4, '{}')`,
			).bind(`ffa-${id}-1`, id, 800_000_000 - 20_214_900, NOW - 1),
		]);

		expect(await createSquadHold(env.DB, squadInput(), NOW)).toEqual({ ok: false, reason: "takings-limit" });
		expect(await count("squads")).toBe(0);
	});

	it("names the fields to fix and writes nothing", async () => {
		expect(await createSquadHold(env.DB, squadInput({ squadName: "" }), NOW)).toEqual({ ok: false, reason: "invalid", fields: ["squadName"] });
		expect(await count("squads")).toBe(0);
	});

	it("lets only one of two Squads racing for the last 5 Places hold them", async () => {
		await setCapacity(5);
		const results = await Promise.all([createSquadHold(env.DB, another("First"), NOW), createSquadHold(env.DB, another("Second"), NOW)]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(await count("squads")).toBe(1);
		expect(await count("registrations")).toBe(5);
	});

	it("lets only one of two Squads racing for one name have it", async () => {
		const results = await Promise.all([createSquadHold(env.DB, another("Lekki Lions"), NOW), createSquadHold(env.DB, another("LEKKI LIONS"), NOW)]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "name-taken" });
		expect(await count("registrations")).toBe(5);
	});
});
