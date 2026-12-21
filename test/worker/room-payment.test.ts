import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { startPayment } from "../../src/lib/online/checkout";
import { confirmPayment } from "../../src/lib/online/confirm";
import { withPaystackFee } from "../../src/lib/online/fee";
import { createHold, HOLD_MS } from "../../src/lib/online/hold";
import { registrationStatus } from "../../src/lib/online/status";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { fakePaystack } from "./fake-paystack";

/** What Paystack charges for the ₦60,000 ticket with a ₦50,000 room, its fee included. */
const WITH_ROOM = withPaystackFee(11_000_000);

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const CUTOFF = Date.parse("2026-11-21T00:00:00+01:00");
const ORIGIN = "https://fitafricafest.com";

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = 6000000, price_frozen = 0,
			        room_price_kobo = 5000000, room_block = 1, room_cutoff_at = ?1 WHERE id = 1`,
		).bind(CUTOFF),
	]);
});

/** A live Hold with one Paystack attempt started, and the fake Paystack that knows it. */
async function held(options: { room?: boolean; phone?: string; plusOne?: boolean; at?: number } = {}) {
	const paystack = fakePaystack();
	const at = options.at ?? NOW;
	const hold = await createHold(
		env.DB,
		{
			name: "Room Payer",
			phone: options.phone ?? "0803 000 0500",
			email: "room-payer@example.test",
			mailingList: false,
			plusOne: options.plusOne ? { name: "Room Plus", phone: "0803 000 0599", email: "" } : null,
			room: options.room ?? true,
		},
		at,
	);
	if (!hold.ok) throw new Error(`setup: ${hold.reason}`);
	const started = await startPayment(env.DB, paystack.config, hold.registrationId, ORIGIN, at);
	if (!started.ok) throw new Error("setup");
	return { paystack, registrationId: hold.registrationId, reference: started.reference };
}

const status = (id: string) => env.DB.prepare("SELECT status FROM registrations WHERE id = ?1").bind(id).first("status");

describe("paying for a room online", () => {
	it("asks Paystack for the Ticket price plus the room price, and its fee", async () => {
		const { paystack } = await held();

		expect(paystack.calls[0].body).toMatchObject({ amount: WITH_ROOM });
	});

	it("accepts only the full amount with the room, and keeps the room once paid", async () => {
		const { paystack, registrationId, reference } = await held();
		paystack.transactions.set(reference, { status: "success", amount: 6000000, currency: "NGN", reference });
		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "mismatch" });

		paystack.transactions.set(reference, { status: "success", amount: WITH_ROOM, currency: "NGN", reference });
		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "paid", registrationId });
		expect(await env.DB.prepare("SELECT has_room FROM registrations").first("has_room")).toBe(1);
	});

	it("marks a late payment needs_refund when its room went to someone else after the Hold ended", async () => {
		const late = await held();
		const later = NOW + HOLD_MS + 60_000;
		const other = await held({ phone: "0803 000 0501", at: later });
		late.paystack.transactions.set(late.reference, { status: "success", amount: WITH_ROOM, currency: "NGN", reference: late.reference });

		expect(await confirmPayment(env.DB, late.paystack.config, late.reference, later + 60_000)).toEqual({
			outcome: "needs-refund",
			registrationId: late.registrationId,
		});
		expect(await status(other.registrationId)).toBe("held");
	});

	it("still issues the Tickets for a late payment whose room is still free before the Room Cut-off", async () => {
		const late = await held();
		late.paystack.transactions.set(late.reference, { status: "success", amount: WITH_ROOM, currency: "NGN", reference: late.reference });

		const result = await confirmPayment(env.DB, late.paystack.config, late.reference, NOW + HOLD_MS + 60_000);

		expect(result.outcome).toBe("paid");
	});

	it("marks a late payment needs_refund once the Room Cut-off has passed, but honours a Hold paid in time", async () => {
		const justBefore = CUTOFF - 60_000;
		const inTime = await held({ at: justBefore });
		inTime.paystack.transactions.set(inTime.reference, { status: "success", amount: WITH_ROOM, currency: "NGN", reference: inTime.reference });
		expect((await confirmPayment(env.DB, inTime.paystack.config, inTime.reference, CUTOFF + 60_000)).outcome).toBe("paid");

		await env.DB.prepare("UPDATE settings SET room_block = 2 WHERE id = 1").run();
		const late = await held({ phone: "0803 000 0502", at: justBefore - HOLD_MS });
		late.paystack.transactions.set(late.reference, { status: "success", amount: WITH_ROOM, currency: "NGN", reference: late.reference });
		expect((await confirmPayment(env.DB, late.paystack.config, late.reference, CUTOFF + 60_000)).outcome).toBe("needs-refund");
	});

	it("shows the room on the confirmation and on both Tickets once paid", async () => {
		const { paystack, reference } = await held({ plusOne: true });
		paystack.transactions.set(reference, { status: "success", amount: WITH_ROOM, currency: "NGN", reference });

		const done = await registrationStatus(env.DB, paystack.config, reference, NOW + 60_000);

		expect(done).toMatchObject({ state: "paid", room: true });
		for (const ticket of done.tickets) expect(await ticketByCode(env.DB, ticket.code)).toMatchObject({ room: true });
	});

	it("shows no room for a Registration without one", async () => {
		const { paystack, reference } = await held({ room: false });
		paystack.transactions.set(reference, { status: "success", amount: withPaystackFee(6_000_000), currency: "NGN", reference });

		const done = await registrationStatus(env.DB, paystack.config, reference, NOW + 60_000);

		expect(done).toMatchObject({ state: "paid", room: false });
		expect(await ticketByCode(env.DB, done.tickets[0].code)).toMatchObject({ room: false });
	});
});
