import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { createHold } from "../../src/lib/online/hold";
import { renewPromoterLink } from "../../src/lib/promoters/promoters";
import { listPromoters, promoterByToken, promotersCsv } from "../../src/lib/promoters/report";
import { promoterAdmin } from "./promoter-helpers";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass } from "../../src/lib/sweat/passes";
import { makePromoter } from "./promoter-helpers";

const NOW = Date.parse("2026-11-12T10:00:00+01:00");
let n = 0;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM sweat_passes"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM promoters"),
		env.DB.prepare("UPDATE settings SET capacity = 200, price_kobo = 5000000, room_price_kobo = 4000000, room_block = 5, room_cutoff_at = ?1 WHERE id = 1").bind(
			Date.parse("2026-11-21T00:00:00+01:00"),
		),
	]);
});

async function staff(role: "admin" | "rep") {
	const email = `report-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name: `Report ${role}`, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function sold(code: string, options: { plusOne?: boolean; room?: boolean } = {}) {
	const rep = await staff("rep");
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name: "Report Guest",
			phone: `0803 000 08${String(++n).padStart(2, "0")}`,
			email: "",
			payment: "cash",
			note: "",
			mailingList: false,
			plusOne: options.plusOne ? { name: "Report Plus", phone: "0803 000 0898", email: "" } : null,
			room: options.room,
			code,
		},
		NOW,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result.registrationId;
}

const freePass = (code: string) =>
	createSweatPass(env.DB, { name: "Free Report", phone: `0803 000 09${String(++n).padStart(2, "0")}`, email: `free-${n}@example.test`, forMinor: false, mailingList: false, code }, NOW);

describe("the Promoter report", () => {
	it("counts paid Registrations, people, Ticket money without rooms, discount, free passes and slots left per code", async () => {
		const ekorun = await makePromoter(NOW, { name: "Ekorun Run Club", code: "EKORUN", percent: 10, maxRegistrations: 5 });
		await makePromoter(NOW, { name: "Quiet Club", code: "QUIET", percent: 10, maxRegistrations: 3 });
		await sold("EKORUN", { plusOne: true });
		await sold("EKORUN", { room: true });
		const cancelled = await sold("EKORUN");
		await cancelRegistration(env.DB, cancelled, { note: "Refund asked", confirmed: true }, await staff("admin"), NOW + 1);
		await createHold(env.DB, { name: "Holding", phone: "0803 000 0899", email: "hold@example.test", mailingList: false, plusOne: null, code: "EKORUN" }, NOW);
		await freePass("EKORUN");
		await freePass("EKORUN");

		const rows = await listPromoters(env.DB, NOW + 2);

		expect(rows.find((r) => r.id === ekorun.id)).toMatchObject({
			name: "Ekorun Run Club",
			code: "EKORUN",
			percent: 10,
			maxRegistrations: 5,
			registrations: 2,
			people: 3,
			// Two ₦45,000 Tickets; the ₦40,000 room is not the Promoter's.
			ticketKobo: 9000000,
			discountKobo: 1000000,
			sweatPasses: 2,
			// Two paid and one live Hold of five.
			slotsLeft: 2,
		});
		expect(rows.find((r) => r.code === "QUIET")).toMatchObject({ registrations: 0, people: 0, ticketKobo: 0, slotsLeft: 3 });
	});

	it("counts what each Ticket cost when it was bought, even if the price changes later", async () => {
		await makePromoter(NOW, { code: "BEFORE", percent: 10 });
		await sold("BEFORE");
		// As if an Admin had changed the price while a Hold on the code waited to be paid.
		await env.DB.prepare("UPDATE settings SET price_kobo = 6000000 WHERE id = 1").run();

		expect((await listPromoters(env.DB, NOW))[0]).toMatchObject({ ticketKobo: 4500000, discountKobo: 500000 });
	});

	it("shows the Promoter's own totals by its private token, with no contact details, and nothing for an unknown token", async () => {
		await makePromoter(NOW, { name: "Token Club", code: "TOKEN", contactName: "Private Person", contactPhone: "0803 000 0888" });
		await sold("TOKEN");
		const token = (await env.DB.prepare("SELECT view_token FROM promoters WHERE code = 'TOKEN'").first<string>("view_token"))!;

		const view = await promoterByToken(env.DB, token, NOW);

		expect(view).toMatchObject({ name: "Token Club", code: "TOKEN", registrations: 1, people: 1, sweatPasses: 0, slotsLeft: 19 });
		expect(JSON.stringify(view)).not.toContain("Private Person");
		expect(JSON.stringify(view)).not.toContain("2348030000888");
		expect(await promoterByToken(env.DB, "0".repeat(40), NOW)).toBeNull();
		// A new private link stops the old one at once.
		const promoterId = (await env.DB.prepare("SELECT id FROM promoters WHERE code = 'TOKEN'").first<number>("id"))!;
		await renewPromoterLink(env.DB, promoterId, await promoterAdmin(NOW), NOW);
		expect(await promoterByToken(env.DB, token, NOW)).toBeNull();
		expect(await promoterByToken(env.DB, "", NOW)).toBeNull();
	});

	it("downloads as CSV, formula-safe, with the money in naira", async () => {
		await makePromoter(NOW, { name: "=Sheet Club", code: "SHEET", percent: 20, contactPhone: "0803 000 0877" });
		await sold("SHEET");

		const csv = await promotersCsv(env.DB, NOW);
		const [header, row] = csv.replace("﻿", "").trim().split("\r\n");

		expect(header).toBe(
			'"Promoter","Code","Percent off","Limit","Paid Registrations","People","Ticket money (₦)","Discount given (₦)","Free Workout Passes","Slots left","Ends (Lagos time)","Status","Contact","Contact phone","Notes"',
		);
		expect(row).toContain(`"'=Sheet Club","SHEET","20","20","1","1","40000","10000","0","19"`);
		expect(row).toContain('"0803 000 0877"');
	});
});
