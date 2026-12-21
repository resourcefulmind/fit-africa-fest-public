import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold } from "../../src/lib/online/hold";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass, sweatPassByCode, sweatPassesCsv, sweatPassForUpgrade, type SweatPassInput } from "../../src/lib/sweat/passes";
import { fakePaystack } from "./fake-paystack";
import { makePromoter } from "./promoter-helpers";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const ORIGIN = "https://fitafricafest.com";
let n = 0;

const pass = async (overrides: Partial<SweatPassInput> = {}) => {
	const result = await createSweatPass(
		env.DB,
		{ name: "Bisi Sweat", phone: "0803 400 0001", email: `up-${++n}@example.test`, forMinor: false, mailingList: false, ...overrides },
		NOW,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result.code;
};

async function staff(role: "admin" | "rep") {
	const email = `up-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name: `Up ${role}`, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function assisted(phone: string) {
	const rep = await staff("rep");
	const sale = await recordAssistedSale(
		env.DB,
		{ saleId: crypto.randomUUID(), repId: rep.id, name: "Bisi Sweat", phone, email: "", payment: "cash", note: "", mailingList: false },
		NOW,
	);
	if (!sale.ok) throw new Error("setup: sale");
	return sale;
}

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM outbox"), env.DB.prepare("DELETE FROM sweat_passes")]);
});

describe("the Upgrade from a Sweat Pass to a Ticket", () => {
	it("fills in Register from an adult's active pass, with the phone as typed in Nigeria", async () => {
		const code = await pass({ name: "Bisi Sweat", phone: "0803 400 0001" });
		expect(await sweatPassForUpgrade(env.DB, code, NOW)).toEqual({ name: "Bisi Sweat", phone: "0803 400 0001", email: `up-${n}@example.test`, promoterCode: null });

		const child = await pass({ name: "Tolu Sweat", forMinor: true });
		expect(await sweatPassForUpgrade(env.DB, child, NOW)).toBeNull();
		expect(await sweatPassForUpgrade(env.DB, "NOT-A-CODE", NOW)).toBeNull();
	});

	it("happens when an Assisted Sale is paid with the pass's phone, and the pass then points to the Ticket", async () => {
		const code = await pass({ phone: "0803 400 0002" });
		const sale = await assisted("0803 400 0002");

		expect(await sweatPassByCode(env.DB, code)).toMatchObject({ status: "upgraded", ticketCode: sale.ticketCode });
		expect(await sweatPassForUpgrade(env.DB, code, NOW)).toBeNull();
	});

	it("happens for a Plus-One's phone on an online payment, pointing to the Plus-One's own Ticket", async () => {
		const code = await pass({ name: "Tunde Sweat", phone: "0803 400 0003" });
		const paystack = fakePaystack();
		const hold = await createHold(
			env.DB,
			{ name: "Chiamaka Guest", phone: "0803 400 0004", email: "guest@example.test", mailingList: false, plusOne: { name: "Tunde Sweat", phone: "0803 400 0003", email: "" }, room: false },
			NOW,
		);
		if (!hold.ok) throw new Error(`setup: ${hold.reason}`);
		const started = await startPayment(env.DB, paystack.config, hold.registrationId, ORIGIN, NOW);
		if (!started.ok) throw new Error("setup: payment");
		paystack.transactions.set(started.reference, { status: "success", amount: withPaystackFee(6_000_000), currency: "NGN", reference: started.reference });

		expect((await confirmPayment(env.DB, paystack.config, started.reference, NOW + 60_000)).outcome).toBe("paid");

		const plusOne = await env.DB.prepare("SELECT code FROM tickets WHERE registration_id = ?1 AND kind = 'plus_one'").bind(hold.registrationId).first<string>("code");
		expect(await sweatPassByCode(env.DB, code)).toMatchObject({ status: "upgraded", ticketCode: plusOne });
	});

	it("leaves a child's pass, and a pass with another phone, as they were", async () => {
		const child = await pass({ name: "Tolu Sweat", phone: "0803 400 0005", forMinor: true });
		const other = await pass({ phone: "0803 400 0006" });

		await assisted("0803 400 0005");

		expect(await sweatPassByCode(env.DB, child)).toMatchObject({ status: "active", ticketCode: null });
		expect(await sweatPassByCode(env.DB, other)).toMatchObject({ status: "active", ticketCode: null });
	});

	it("is undone in effect when an Admin cancels that Registration, so the pass gets its holder into The Sweat again", async () => {
		const code = await pass({ phone: "0803 400 0007" });
		const sale = await assisted("0803 400 0007");
		const admin = await staff("admin");

		await cancelRegistration(env.DB, sale.registrationId, { note: "Asked on WhatsApp", confirmed: true }, admin, NOW + 60_000);

		expect(await sweatPassByCode(env.DB, code)).toMatchObject({ status: "active", ticketCode: null });
	});
});

describe("the Sweat Pass CSV", () => {
	it("lists every pass with phone as text, under 18, status and Mailing List, and keeps typed formulas as text", async () => {
		await pass({ name: "=HYPERLINK(\"x\")", phone: "0803 400 0008", mailingList: true });
		await pass({ name: "Tolu Sweat", phone: "0803 400 0008", forMinor: true });
		const lines = (await sweatPassesCsv(env.DB)).replace(/^﻿/, "").trimEnd().split("\r\n");

		expect(lines[0]).toBe('"Name","Phone","Email","Under 18","Status","Mailing List","Signed up (Lagos time)"');
		expect(lines).toHaveLength(3);
		expect(lines).toContainEqual(expect.stringMatching(/^"'=HYPERLINK\(""x""\)","0803 400 0008","up-\d+@example\.test","No","Free Workout Pass","Yes","3 Nov 2026, 14:00"$/));
		expect(lines).toContainEqual(expect.stringMatching(/^"Tolu Sweat","0803 400 0008",.*"Yes \(signed up by a parent or guardian\)","Free Workout Pass","No",/));
	});
});

describe("a Sweat Pass through a Promoter's link", () => {
	const promoterOf = (code: string) => env.DB.prepare("SELECT promoter_id FROM sweat_passes WHERE code = ?1").bind(code).first("promoter_id");

	it("records the Promoter, typed in any case, with no limit", async () => {
		const promoter = await makePromoter(NOW, { code: "FREEONE", maxRegistrations: 1 });

		const first = await pass({ phone: "0803 400 0101", code: "freeone" });
		const second = await pass({ phone: "0803 400 0102", code: "FREEONE" });

		expect(await promoterOf(first)).toBe(promoter.id);
		expect(await promoterOf(second)).toBe(promoter.id);
	});

	it("records an ended code's Promoter, and ignores an unknown code so a typo never stops a free sign-up", async () => {
		const ended = await makePromoter(NOW, { code: "FREEEND", endsAt: NOW });

		expect(await promoterOf(await pass({ phone: "0803 400 0103", code: "FREEEND" }))).toBe(ended.id);
		expect(await promoterOf(await pass({ phone: "0803 400 0104", code: "NOSUCHCODE" }))).toBeNull();
	});

	it("keeps the first Promoter when the same person signs up again through another link", async () => {
		const first = await makePromoter(NOW, { code: "FREEFIRST" });
		await makePromoter(NOW, { code: "FREESECOND" });
		const code = await pass({ phone: "0803 400 0105", email: "again@example.test", code: "FREEFIRST" });

		const again = await createSweatPass(
			env.DB,
			{ name: "Bisi Sweat", phone: "0803 400 0105", email: "again@example.test", forMinor: false, mailingList: false, code: "FREESECOND" },
			NOW,
		);

		expect(again).toMatchObject({ ok: false, reason: "already-has-one" });
		expect(await promoterOf(code)).toBe(first.id);
	});

	it("carries a usable code into the Upgrade, and drops one that has ended", async () => {
		await makePromoter(NOW, { code: "FREEUP", endsAt: NOW + 1000 });
		const code = await pass({ phone: "0803 400 0106", code: "FREEUP" });

		expect(await sweatPassForUpgrade(env.DB, code, NOW)).toMatchObject({ promoterCode: "FREEUP" });
		expect(await sweatPassForUpgrade(env.DB, code, NOW + 1000)).toMatchObject({ promoterCode: null });
	});
});
