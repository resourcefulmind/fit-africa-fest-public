import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { swapGuest } from "../../src/lib/admin/changes";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold, HOLD_MS } from "../../src/lib/online/hold";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { markRefunded, markShareRefunded, refundsDue } from "../../src/lib/online/refunds";
import { fakePaystack, type FakePaystack } from "./fake-paystack";
import { paidSquadOnline, SQUAD_CHARGED, SQUAD_SHARE, squadWithPayment } from "./squad-payments";

/** What Paystack charges for the ₦60,000 ticket, its fee included. */
const CHARGED = withPaystackFee(6_000_000);

const NOW = Date.parse("2026-11-20T09:00:00+01:00");
const LATER = NOW + HOLD_MS + 60_000;
const ORIGIN = "https://fitafricafest.com";
let n = 0;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM squads"),
		env.DB.prepare("UPDATE settings SET capacity = 200, price_kobo = 6000000, price_frozen = 0 WHERE id = 1"),
	]);
});

async function staff(role: "admin" | "rep"): Promise<StaffMember> {
	const email = `refunds-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name: role === "admin" ? "Refund Admin" : "Refund Rep", role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function hold(name: string) {
	const held = await createHold(
		env.DB,
		{ name, phone: `0803 300 ${String(++n).padStart(4, "0")}`, email: `refund-guest-${n}@example.test`, mailingList: false, plusOne: null },
		NOW,
	);
	if (!held.ok) throw new Error(`setup: ${held.reason}`);
	return held.registrationId;
}

async function attempt(paystack: FakePaystack, registrationId: string) {
	const started = await startPayment(env.DB, paystack.config, registrationId, ORIGIN, NOW);
	if (!started.ok) throw new Error("setup");
	paystack.transactions.set(started.reference, {
		status: "success",
		amount: CHARGED,
		currency: "NGN",
		reference: started.reference,
	});
	return started.reference;
}

/** A Guest who paid after their Hold lapsed and someone else took the last Place. */
async function paidTooLate() {
	await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();
	const paystack = fakePaystack();
	const registrationId = await hold("Late Payer");
	const reference = await attempt(paystack, registrationId);
	const other = await createHold(
		env.DB,
		{ name: "Quick Guest", phone: "0803 300 9999", email: "quick@example.test", mailingList: false, plusOne: null },
		LATER,
	);
	expect(other.ok).toBe(true);
	expect(await confirmPayment(env.DB, paystack.config, reference, LATER)).toEqual({ outcome: "needs-refund", registrationId });
	return { registrationId, reference };
}

describe("payments to refund", () => {
	it("lists a late payment that found no Places, with its Paystack reference, amount and the Guest's contact", async () => {
		const { registrationId, reference } = await paidTooLate();

		expect(await refundsDue(env.DB)).toEqual([
			{
				reference,
				registrationId,
				reason: "late",
				amountKobo: CHARGED,
				paidAt: LATER,
				guestName: "Late Payer",
				guestPhone: expect.stringMatching(/^2348033/),
				guestEmail: expect.stringMatching(/^refund-guest-\d+@example\.test$/),
				// From Paystack's record of the payment (the fake's customer).
				payerEmail: "someone@example.test",
				refund: null,
			},
		]);
	});

	it("lists the second payment for a Registration that was already paid, and not the one that bought the Tickets", async () => {
		const paystack = fakePaystack();
		const registrationId = await hold("Twice Payer");
		const first = await attempt(paystack, registrationId);
		const second = await attempt(paystack, registrationId);
		expect((await confirmPayment(env.DB, paystack.config, first, NOW)).outcome).toBe("paid");
		await confirmPayment(env.DB, paystack.config, second, NOW + 1000);

		expect(await refundsDue(env.DB)).toMatchObject([{ reference: second, registrationId, reason: "paid-twice", amountKobo: CHARGED }]);
	});

	it("still lists a second payment, with Paystack's payer, and marks it refunded after an Admin swaps the Guest", async () => {
		const paystack = fakePaystack();
		const admin = await staff("admin");
		const registrationId = await hold("Seller Payer");
		const first = await attempt(paystack, registrationId);
		const second = await attempt(paystack, registrationId);
		expect((await confirmPayment(env.DB, paystack.config, first, NOW)).outcome).toBe("paid");

		const newGuest = { name: "New Guest", phone: "0803 300 7777", email: "new@example.test" };
		expect((await swapGuest(env.DB, registrationId, newGuest, admin, NOW)).ok).toBe(true);
		// The second payment's webhook arrives after the swap.
		await confirmPayment(env.DB, paystack.config, second, NOW + 1000);

		expect(await refundsDue(env.DB)).toMatchObject([
			{ reference: second, registrationId, reason: "paid-twice", guestName: "New Guest", payerEmail: "someone@example.test" },
		]);
		// The payment that bought the Tickets still settles the Registration, so it is not on the list.
		const settling = env.DB.prepare("SELECT paystack_reference FROM registrations WHERE id = ?1").bind(registrationId);
		expect(await settling.first("paystack_reference")).toBe(first);
		expect(await markRefunded(env.DB, { reference: second, note: "Refunded on Paystack" }, admin, NOW + 2000)).toEqual({ ok: true });
	});

	it("is empty while every payment bought its Tickets", async () => {
		const paystack = fakePaystack();
		const reference = await attempt(paystack, await hold("On Time"));
		await confirmPayment(env.DB, paystack.config, reference, NOW);

		expect(await refundsDue(env.DB)).toEqual([]);
	});
});

describe("marking a payment refunded", () => {
	it("records which Admin refunded it, when and their note, and logs it once", async () => {
		const { registrationId, reference } = await paidTooLate();
		const admin = await staff("admin");

		expect(await markRefunded(env.DB, { reference, note: "  Refunded from the Paystack dashboard  " }, admin, LATER + 5000)).toEqual({ ok: true });
		expect(await markRefunded(env.DB, { reference, note: "Again" }, admin, LATER + 6000)).toEqual({ ok: false, reason: "already-refunded" });

		expect((await refundsDue(env.DB))[0].refund).toEqual({
			at: LATER + 5000,
			byName: "Refund Admin",
			note: "Refunded from the Paystack dashboard",
		});
		const audit = await env.DB.prepare(
			"SELECT actor_id, action, subject_type, subject_id, detail FROM audit_log WHERE action = 'registration.refunded'",
		).all();
		expect(audit.results).toEqual([
			{
				actor_id: admin.id,
				action: "registration.refunded",
				subject_type: "registration",
				subject_id: registrationId,
				detail: JSON.stringify({ reference, amountKobo: CHARGED, note: "Refunded from the Paystack dashboard" }),
			},
		]);
	});

	it("needs a note of up to 200 characters", async () => {
		const { reference } = await paidTooLate();
		const admin = await staff("admin");

		expect(await markRefunded(env.DB, { reference, note: "   " }, admin, LATER)).toEqual({ ok: false, reason: "invalid", fields: ["note"] });
		expect(await markRefunded(env.DB, { reference, note: "x".repeat(201) }, admin, LATER)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["note"],
		});
		expect((await refundsDue(env.DB))[0].refund).toBeNull();
	});

	it("is refused to a Rep, and for a payment that bought its Tickets", async () => {
		const { reference } = await paidTooLate();
		expect(await markRefunded(env.DB, { reference, note: "Not mine to do" }, await staff("rep"), LATER)).toEqual({
			ok: false,
			reason: "forbidden",
		});

		await env.DB.prepare("UPDATE settings SET capacity = 200 WHERE id = 1").run();
		const paystack = fakePaystack();
		const kept = await attempt(paystack, await hold("Kept Ticket"));
		await confirmPayment(env.DB, paystack.config, kept, NOW);
		expect(await markRefunded(env.DB, { reference: kept, note: "Wrong row" }, await staff("admin"), LATER)).toEqual({
			ok: false,
			reason: "not-found",
		});
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'registration.refunded'").first("n")).toBe(0);
	});
});

describe("Squad shares to refund", () => {
	const cancel = (registrationId: string, admin: StaffMember) =>
		cancelRegistration(env.DB, registrationId, { note: "Asked on WhatsApp", confirmed: true }, admin, NOW + 1000);

	it("lists a cancelled member's Squad share against the Squad's payment, with the member's contact and the Squad Lead as the payer", async () => {
		const squad = await paidSquadOnline(NOW);
		const bisi = squad.members[1];
		await cancel(bisi.id, await staff("admin"));

		expect(await refundsDue(env.DB)).toEqual([
			{
				reference: squad.reference,
				registrationId: bisi.id,
				reason: "squad-share",
				amountKobo: SQUAD_SHARE,
				paidAt: NOW,
				guestName: "Bisi Two",
				guestPhone: expect.stringMatching(/^2348036/),
				guestEmail: expect.stringMatching(/^bisi\.\d+@example\.test$/),
				payerEmail: expect.stringMatching(/^ada\.lead\.\d+@example\.test$/),
				refund: null,
			},
		]);
	});

	it("records which Admin refunded one share, when and their note, on that member only, and logs it once", async () => {
		const admin = await staff("admin");
		const squad = await paidSquadOnline(NOW);
		const [, bisi, chidi] = squad.members;
		await cancel(bisi.id, admin);
		await cancel(chidi.id, admin);

		const input = { registrationId: bisi.id, note: "  Refunded ₦40,000 in Paystack  " };
		expect(await markShareRefunded(env.DB, input, admin, NOW + 5000)).toEqual({ ok: true });
		expect(await markShareRefunded(env.DB, { ...input, note: "Again" }, admin, NOW + 6000)).toEqual({ ok: false, reason: "already-refunded" });

		expect(await refundsDue(env.DB)).toMatchObject([
			{ registrationId: chidi.id, reason: "squad-share", refund: null },
			{ registrationId: bisi.id, reason: "squad-share", amountKobo: SQUAD_SHARE, refund: { at: NOW + 5000, byName: "Refund Admin", note: "Refunded ₦40,000 in Paystack" } },
		]);
		const audit = await env.DB.prepare("SELECT actor_id, subject_type, subject_id, detail FROM audit_log WHERE action = 'registration.share_refunded'").all();
		expect(audit.results).toEqual([
			{
				actor_id: admin.id,
				subject_type: "registration",
				subject_id: bisi.id,
				detail: JSON.stringify({ reference: squad.reference, amountKobo: SQUAD_SHARE, note: "Refunded ₦40,000 in Paystack" }),
			},
		]);
	});

	it("needs a note, and is refused to a Rep and for a member who was not cancelled", async () => {
		const admin = await staff("admin");
		const squad = await paidSquadOnline(NOW);
		const [, bisi, chidi] = squad.members;
		await cancel(bisi.id, admin);

		expect(await markShareRefunded(env.DB, { registrationId: bisi.id, note: " " }, admin, NOW + 5000)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["note"],
		});
		expect(await markShareRefunded(env.DB, { registrationId: bisi.id, note: "Not mine" }, await staff("rep"), NOW + 5000)).toEqual({
			ok: false,
			reason: "forbidden",
		});
		expect(await markShareRefunded(env.DB, { registrationId: chidi.id, note: "Still coming" }, admin, NOW + 5000)).toEqual({
			ok: false,
			reason: "not-found",
		});
		expect((await refundsDue(env.DB))[0].refund).toBeNull();
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'registration.share_refunded'").first("n")).toBe(0);
	});

	it("lists a Squad paid after its Places had gone as its whole payment, late, and no shares", async () => {
		await env.DB.prepare("UPDATE settings SET capacity = 5 WHERE id = 1").run();
		const squad = await squadWithPayment(NOW);
		// The Hold has ended, and someone else takes one of the five Places.
		const other = await createHold(
			env.DB,
			{ name: "Quick Guest", phone: "0803 300 9999", email: "quick@example.test", mailingList: false, plusOne: null },
			LATER,
		);
		expect(other.ok).toBe(true);
		expect((await confirmPayment(env.DB, squad.paystack.config, squad.reference, LATER)).outcome).toBe("needs-refund");

		expect(await refundsDue(env.DB)).toMatchObject([
			{ reference: squad.reference, registrationId: squad.members[0].id, reason: "late", amountKobo: SQUAD_CHARGED },
		]);
		expect(await refundsDue(env.DB)).toHaveLength(1);
	});
});
