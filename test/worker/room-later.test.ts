import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { listAudit } from "../../src/lib/audit";
import type { EmailMessage, EmailSender } from "../../src/lib/email/sender";
import { withPaystackFee } from "../../src/lib/online/fee";
import { drainEmailOutbox } from "../../src/lib/outbox/email";
import { repBalance } from "../../src/lib/handovers";
import { confirmPayment } from "../../src/lib/online/confirm";
import { refundsDue } from "../../src/lib/online/refunds";
import { POLL_VERIFY_MS, registrationStatus } from "../../src/lib/online/status";
import { onlineTakings } from "../../src/lib/online/takings";
import { handlePaystackWebhook } from "../../src/lib/online/webhook";
import { pendingRoomLink, recordRoomSale, startRoomPayment } from "../../src/lib/rooms/later";
import { roomListCsv } from "../../src/lib/rooms/room-list";
import { recordAssistedSale, saleFor } from "../../src/lib/sales/assisted-sale";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { fakePaystack, sign } from "./fake-paystack";

/** What Paystack charges for the ₦50,000 room, its fee included. */
const LINK = withPaystackFee(5_000_000);

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const CUTOFF = Date.parse("2026-11-21T00:00:00+01:00");
const ORIGIN = "https://fitafricafest.com";
let admin: StaffMember;
let rep: StaffMember;
let otherRep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM handovers"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = 6000000, price_frozen = 0,
			        room_price_kobo = 5000000, room_block = 1, room_cutoff_at = ?1 WHERE id = 1`,
		).bind(CUTOFF),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "room-later-admin@example.test", name: "Room Later Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "room-later-rep@example.test", name: "Room Later Rep", role: "rep" }, NOW);
		await addStaff(env.DB, { email: "room-later-other@example.test", name: "Other Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "room-later-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "room-later-rep@example.test"))!;
		otherRep = (await findActiveStaff(env.DB, "room-later-other@example.test"))!;
	}
});

/** A paid Assisted Sale by `rep`, without a room unless asked. */
async function sold(options: { email?: string; phone?: string; room?: boolean } = {}) {
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name: "Later Guest",
			phone: options.phone ?? "0803 000 1100",
			email: options.email ?? "",
			payment: "cash",
			note: "",
			mailingList: false,
			room: options.room ?? false,
		},
		NOW,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result.registrationId;
}

describe("making a Paystack link for a room added later", () => {
	it("asks Paystack for the room price alone, tied to the existing Registration", async () => {
		const paystack = fakePaystack();
		const id = await sold({ email: "later-guest@example.test" });

		const result = await startRoomPayment(env.DB, paystack.config, id, admin, ORIGIN, NOW);

		expect(result).toEqual({
			ok: true,
			reference: `ffa-${id}-1`,
			authorizationUrl: `https://checkout.paystack.com/ffa-${id}-1`,
			amountKobo: LINK,
		});
		expect(paystack.calls).toHaveLength(1);
		expect(paystack.calls[0].body).toMatchObject({
			email: "later-guest@example.test",
			amount: LINK,
			currency: "NGN",
			reference: `ffa-${id}-1`,
			callback_url: `${ORIGIN}/register/done`,
			metadata: { registration_id: id, purpose: "room" },
		});
	});

	it("gives every link its own reference, and a Guest with no email a placeholder Paystack accepts", async () => {
		const paystack = fakePaystack();
		const id = await sold({ phone: "0803 000 1101" });

		const first = await startRoomPayment(env.DB, paystack.config, id, rep, ORIGIN, NOW);
		const second = await startRoomPayment(env.DB, paystack.config, id, rep, ORIGIN, NOW + 60_000);

		expect(first).toMatchObject({ ok: true, reference: `ffa-${id}-1` });
		expect(second).toMatchObject({ ok: true, reference: `ffa-${id}-2` });
		expect(paystack.calls[0].body).toMatchObject({ email: "2348030001101@fitafricafest.com" });
	});

	it("lets the Rep who sold it or any Admin make one, and nobody else", async () => {
		const paystack = fakePaystack();
		const id = await sold();
		await addStaff(env.DB, { email: "room-later-door@example.test", name: "Door", role: "door" }, NOW);
		const door = (await findActiveStaff(env.DB, "room-later-door@example.test"))!;

		expect(await startRoomPayment(env.DB, paystack.config, id, otherRep, ORIGIN, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await startRoomPayment(env.DB, paystack.config, id, door, ORIGIN, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(paystack.calls).toHaveLength(0);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM payment_attempts").first("n")).toBe(0);
		expect(await startRoomPayment(env.DB, paystack.config, id, rep, ORIGIN, NOW)).toMatchObject({ ok: true });
		expect(await startRoomPayment(env.DB, paystack.config, id, admin, ORIGIN, NOW)).toMatchObject({ ok: true });
	});

	it("makes no link when the Registration has a room, the Room Block is taken, or rooms are closed", async () => {
		const paystack = fakePaystack();
		const withRoom = await sold({ room: true });
		const without = await sold({ phone: "0803 000 1102" });

		expect(await startRoomPayment(env.DB, paystack.config, withRoom, admin, ORIGIN, NOW)).toEqual({ ok: false, reason: "has-room" });
		expect(await startRoomPayment(env.DB, paystack.config, without, admin, ORIGIN, NOW)).toEqual({ ok: false, reason: "rooms-sold-out" });
		await env.DB.prepare("UPDATE settings SET room_block = 2 WHERE id = 1").run();
		expect(await startRoomPayment(env.DB, paystack.config, without, admin, ORIGIN, CUTOFF)).toEqual({ ok: false, reason: "rooms-closed" });
		await env.DB.prepare("UPDATE settings SET room_price_kobo = NULL WHERE id = 1").run();
		expect(await startRoomPayment(env.DB, paystack.config, without, admin, ORIGIN, NOW)).toEqual({ ok: false, reason: "rooms-closed" });
		expect(paystack.calls).toHaveLength(0);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM payment_attempts").first("n")).toBe(0);
	});

	it("makes no link when the room price would take Online Takings past the Paystack limit", async () => {
		const paystack = fakePaystack();
		const id = await sold();
		// Verified online money just under the limit, seeded as confirmPayment writes it.
		await seedTakings(800_000_000 - LINK + 1);

		expect(await startRoomPayment(env.DB, paystack.config, id, admin, ORIGIN, NOW)).toEqual({ ok: false, reason: "takings-limit" });
		expect(paystack.calls).toHaveLength(0);

		await env.DB.prepare("UPDATE payments SET amount_kobo = amount_kobo - 1").run();
		expect(await startRoomPayment(env.DB, paystack.config, id, admin, ORIGIN, NOW)).toMatchObject({ ok: true, amountKobo: LINK });
	});
});

describe("sending the room link", () => {
	it("logs who made the link and queues it by email to a Guest with an address", async () => {
		const paystack = fakePaystack();
		const id = await sold({ email: "later-mail@example.test" });
		const quiet = await sold({ phone: "0803 000 1103" });
		await env.DB.prepare("UPDATE settings SET room_block = 2 WHERE id = 1").run();

		const { reference } = (await startRoomPayment(env.DB, paystack.config, id, rep, ORIGIN, NOW)) as { reference: string };
		await startRoomPayment(env.DB, paystack.config, quiet, rep, ORIGIN, NOW);

		const audit = (await listAudit(env.DB)).filter((e) => e.action === "room.link_made");
		expect(audit.map(({ actorId, subjectId, detail }) => ({ actorId, subjectId, detail }))).toEqual([
			{ actorId: rep.id, subjectId: quiet, detail: { reference: `ffa-${quiet}-1`, amountKobo: LINK } },
			{ actorId: rep.id, subjectId: id, detail: { reference, amountKobo: LINK } },
		]);
		const { results } = await env.DB.prepare("SELECT channel, template, status, payment_reference AS ref FROM outbox WHERE template = 'room_link'").all();
		expect(results).toEqual([{ channel: "email", template: "room_link", status: "pending", ref: reference }]);
	});

	it("emails the Guest the link and the room price from the outbox, without the Ticket's QR", async () => {
		const { reference } = await linked({ email: "later-drain@example.test" });
		const sent: EmailMessage[] = [];
		const sender: EmailSender = { send: async (m) => (sent.push(m), { ok: true, id: "re_room" }) };

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 5 });

		const email = sent.find((m) => m.to === "later-drain@example.test" && m.subject.includes("Deluxe Suite"));
		expect(email).toMatchObject({ subject: "Pay for your Deluxe Suite at Fit Africa Fest" });
		expect(email!.attachments).toBeUndefined();
		expect(email!.text).toContain(`https://checkout.paystack.com/${reference}`);
		expect(email!.text).toContain("pay ₦50,929 for a Deluxe Suite");
		expect(email!.html).toContain(`href="https://checkout.paystack.com/${reference}"`);
		expect(
			await env.DB.prepare("SELECT status FROM outbox WHERE payment_reference = ?1").bind(reference).first("status"),
		).toBe("sent");
	});

	it("drops a waiting room link email once the Registration has its room", async () => {
		const { paystack, reference, pay } = await linked({ email: "later-drop@example.test" });
		pay();
		await confirmPayment(env.DB, paystack.config, reference, NOW + 1000);
		const sent: EmailMessage[] = [];
		const sender: EmailSender = { send: async (m) => (sent.push(m), { ok: true, id: "re_room" }) };

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 5 });

		expect(sent.filter((m) => m.subject.includes("Deluxe Suite"))).toEqual([]);
		expect(
			await env.DB.prepare("SELECT status FROM outbox WHERE payment_reference = ?1").bind(reference).first("status"),
		).toBe("failed");
	});

	it("shows staff the latest link still to pay, until the room is attached", async () => {
		const { paystack, id, reference, pay } = await linked({ email: "later-show@example.test" });

		expect(await pendingRoomLink(env.DB, id)).toEqual({
			reference,
			url: `https://checkout.paystack.com/${reference}`,
			amountKobo: LINK,
			createdAt: NOW,
			emailed: true,
		});
		pay();
		await confirmPayment(env.DB, paystack.config, reference, NOW + 1000);
		expect(await pendingRoomLink(env.DB, id)).toBeNull();
	});

	it("makes no link and queues nothing when Paystack gives no Checkout", async () => {
		const paystack = fakePaystack();
		paystack.failWith = Response.json({ status: false, message: "Invalid key" }, { status: 401 });
		const id = await sold({ email: "later-fail@example.test" });

		expect(await startRoomPayment(env.DB, paystack.config, id, admin, ORIGIN, NOW)).toEqual({ ok: false, reason: "unavailable" });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE template = 'room_link'").first("n")).toBe(0);
	});
});

/** A paid sale with a room link made for it, and the fake Paystack that knows the link. */
async function linked(options: { email?: string; phone?: string } = {}) {
	const paystack = fakePaystack();
	const id = await sold(options);
	const started = await startRoomPayment(env.DB, paystack.config, id, rep, ORIGIN, NOW);
	if (!started.ok) throw new Error(`setup: ${started.reason}`);
	const pay = (amount = LINK, currency = "NGN") =>
		paystack.transactions.set(started.reference, { status: "success", amount, currency, reference: started.reference });
	return { paystack, id, reference: started.reference, pay };
}

const guestCode = (id: string) =>
	env.DB.prepare("SELECT code FROM tickets WHERE registration_id = ?1 AND kind = 'guest'").bind(id).first<string>("code");

describe("verifying a room payment", () => {
	it("attaches the room once Paystack confirms the room price, everywhere the room shows", async () => {
		const { paystack, id, reference, pay } = await linked();
		pay();

		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "paid", registrationId: id });

		expect(await saleFor(env.DB, id, admin)).toMatchObject({ status: "paid", room: true, amountKobo: 6000000 });
		expect(await ticketByCode(env.DB, (await guestCode(id))!)).toMatchObject({ room: true });
		expect(await roomListCsv(env.DB)).toContain(`"Later Guest","0803 000 1100","","Saturday 5 December 2026","1"`);
		expect(await onlineTakings(env.DB)).toMatchObject({ takingsKobo: LINK });
		// Paid to Paystack, so the Rep owes only the Ticket they sold.
		expect(await repBalance(env.DB, rep.id)).toBe(6000000);
		const audit = (await listAudit(env.DB)).find((e) => e.action === "room.paid");
		expect(audit).toMatchObject({ actorId: null, subjectId: id, detail: { reference, amountKobo: LINK, channel: "card" } });
	});

	it("checks the amount against the room price when the link was made, and writes nothing otherwise", async () => {
		const { paystack, id, reference, pay } = await linked();
		await env.DB.prepare("UPDATE settings SET room_price_kobo = 5500000 WHERE id = 1").run();

		for (const [amount, currency] of [[LINK - 100, "NGN"], [LINK + 100, "NGN"], [LINK, "USD"]] as const) {
			pay(amount, currency);
			expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "mismatch" });
		}
		expect(await saleFor(env.DB, id, admin)).toMatchObject({ room: false });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM payments").first("n")).toBe(0);

		pay(LINK);
		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000)).toEqual({ outcome: "paid", registrationId: id });
	});

	it("changes nothing when the same payment is confirmed again", async () => {
		const { paystack, id, reference, pay } = await linked();
		pay();
		await confirmPayment(env.DB, paystack.config, reference, NOW + 60_000);

		expect(await confirmPayment(env.DB, paystack.config, reference, NOW + 120_000)).toEqual({ outcome: "paid", registrationId: id });
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM payments").first("n")).toBe(1);
		expect((await listAudit(env.DB)).filter((e) => e.action.startsWith("room.") && e.action !== "room.link_made")).toHaveLength(1);
		expect(await refundsDue(env.DB)).toEqual([]);
	});
});

describe("the webhook and the confirmation page for a room payment", () => {
	it("attaches the room from a signed charge.success webhook", async () => {
		const { paystack, id, reference, pay } = await linked();
		pay();
		const body = JSON.stringify({ event: "charge.success", data: { reference, amount: LINK, currency: "NGN", status: "success" } });

		const response = await handlePaystackWebhook(
			new Request("https://fitafricafest.com/api/paystack/webhook", {
				method: "POST",
				headers: { "x-paystack-signature": await sign(body) },
				body,
			}),
			{ db: env.DB, paystack: paystack.config, now: NOW + 60_000 },
		);

		expect(response.status).toBe(200);
		expect(await saleFor(env.DB, id, admin)).toMatchObject({ room: true });
	});

	it("waits, then asks Paystack itself when the webhook is lost, and shows the Tickets with the room", async () => {
		const { paystack, id, reference, pay } = await linked();

		expect(await registrationStatus(env.DB, paystack.config, reference, NOW + 1000)).toEqual({
			state: "waiting",
			tickets: [],
			room: false,
			roomPayment: true,
		});
		pay();
		const done = await registrationStatus(env.DB, paystack.config, reference, NOW + 1000 + POLL_VERIFY_MS);

		expect(done).toEqual({
			state: "paid",
			tickets: [{ kind: "guest", name: "Later Guest", code: await guestCode(id), phone: "2348030001100" }],
			room: true,
			roomPayment: true,
		});
	});

	it("says the room payment will be refunded when the room could not be attached", async () => {
		const { paystack, reference, pay } = await linked();
		await sold({ phone: "0803 000 1106", room: true });
		pay();

		expect(await registrationStatus(env.DB, paystack.config, reference, NOW + 1000)).toMatchObject({
			state: "needs-refund",
			room: false,
			roomPayment: true,
		});
	});

	it("lets an Admin make a link for an online Registration, which then settles without a refund", async () => {
		const paystack = fakePaystack();
		const id = crypto.randomUUID();
		await seedOnline(id, 6000000);
		const started = await startRoomPayment(env.DB, paystack.config, id, admin, ORIGIN, NOW);
		if (!started.ok) throw new Error(started.reason);
		paystack.transactions.set(started.reference, { status: "success", amount: LINK, currency: "NGN", reference: started.reference });

		expect((await confirmPayment(env.DB, paystack.config, started.reference, NOW + 60_000)).outcome).toBe("paid");
		expect(await refundsDue(env.DB)).toEqual([]);
		expect(await onlineTakings(env.DB)).toMatchObject({ takingsKobo: 6000000 + LINK });
	});
});

describe("a room payment that can no longer get its room", () => {
	it("goes on the refund list when the last room went to someone else first", async () => {
		const late = await linked();
		await sold({ phone: "0803 000 1104", room: true });
		late.pay();

		expect(await confirmPayment(env.DB, late.paystack.config, late.reference, NOW + 60_000)).toEqual({
			outcome: "needs-refund",
			registrationId: late.id,
		});
		expect(await saleFor(env.DB, late.id, admin)).toMatchObject({ status: "paid", room: false });
		expect(await refundsDue(env.DB)).toMatchObject([{ reference: late.reference, reason: "room", amountKobo: LINK, refund: null }]);
		expect((await listAudit(env.DB)).filter((e) => e.action.startsWith("room.")).map((e) => e.action)).toEqual([
			"room.needs_refund",
			"room.link_made",
		]);
		// Asked again, it is answered from our records.
		expect((await confirmPayment(env.DB, late.paystack.config, late.reference, NOW + 120_000)).outcome).toBe("needs-refund");
	});

	it("does not name our own placeholder address as the payer to refund", async () => {
		const late = await linked({ phone: "0803 000 1109" });
		late.pay();
		await confirmPayment(env.DB, late.paystack.config, late.reference, CUTOFF);
		await env.DB.prepare(`UPDATE payments SET raw = json_set(raw, '$.customer.email', '2348030001109@fitafricafest.com')`).run();

		expect(await refundsDue(env.DB)).toMatchObject([{ reference: late.reference, guestEmail: null, payerEmail: null }]);
	});

	it("goes on the refund list when it arrives from the Room Cut-off on", async () => {
		const late = await linked();
		late.pay();

		expect((await confirmPayment(env.DB, late.paystack.config, late.reference, CUTOFF)).outcome).toBe("needs-refund");
		expect(await refundsDue(env.DB)).toMatchObject([{ reference: late.reference, reason: "room" }]);
	});

	it("gives the last room to one of two Guests paying at once, and lists the other for a refund", async () => {
		const first = await linked();
		const second = await linked({ phone: "0803 000 1105" });
		first.pay();
		second.pay();

		const outcomes = await Promise.all([
			confirmPayment(env.DB, first.paystack.config, first.reference, NOW + 60_000),
			confirmPayment(env.DB, second.paystack.config, second.reference, NOW + 60_000),
		]);

		expect(outcomes.map((o) => o.outcome).sort()).toEqual(["needs-refund", "paid"]);
		expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM registrations WHERE has_room = 1").first("n")).toBe(1);
		expect(await refundsDue(env.DB)).toHaveLength(1);
	});
});

describe("a Rep recording a room added later as an Assisted Sale", () => {
	it("adds the room and its price to what the Rep owes, in one change, and logs how it was paid", async () => {
		const id = await sold();

		expect(await recordRoomSale(env.DB, id, { payment: "transfer", note: "GTB alert 14:02" }, rep, NOW)).toEqual({ ok: true });

		expect(await saleFor(env.DB, id, rep)).toMatchObject({ room: true, amountKobo: 11000000 });
		expect(await repBalance(env.DB, rep.id)).toBe(11000000);
		expect(await roomListCsv(env.DB)).toContain(`"Later Guest"`);
		expect(await ticketByCode(env.DB, (await guestCode(id))!)).toMatchObject({ room: true });
		expect(await onlineTakings(env.DB)).toMatchObject({ takingsKobo: 0 });
		const audit = (await listAudit(env.DB)).find((e) => e.action === "room.sold");
		expect(audit).toMatchObject({ actorId: rep.id, subjectId: id, detail: { payment: "transfer", note: "GTB alert 14:02", amountKobo: 5000000 } });
	});

	it("is only for the Rep who sold the Ticket", async () => {
		const id = await sold();
		const online = crypto.randomUUID();
		await seedOnline(online, 6000000);

		expect(await recordRoomSale(env.DB, id, { payment: "cash", note: "" }, otherRep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await recordRoomSale(env.DB, id, { payment: "cash", note: "" }, admin, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await recordRoomSale(env.DB, online, { payment: "cash", note: "" }, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await recordRoomSale(env.DB, crypto.randomUUID(), { payment: "cash", note: "" }, rep, NOW)).toEqual({ ok: false, reason: "not-found" });
		expect(await repBalance(env.DB, rep.id)).toBe(6000000);
	});

	it("charges nothing when the Room Block is taken, the Room Cut-off has passed, or a room is already there", async () => {
		const id = await sold();
		const withRoom = await sold({ phone: "0803 000 1107", room: true });

		expect(await recordRoomSale(env.DB, id, { payment: "cash", note: "" }, rep, NOW)).toEqual({ ok: false, reason: "rooms-sold-out" });
		expect(await recordRoomSale(env.DB, withRoom, { payment: "cash", note: "" }, rep, NOW)).toEqual({ ok: false, reason: "has-room" });
		await env.DB.prepare("UPDATE settings SET room_block = 2 WHERE id = 1").run();
		expect(await recordRoomSale(env.DB, id, { payment: "cash", note: "" }, rep, CUTOFF)).toEqual({ ok: false, reason: "rooms-closed" });
		expect(await repBalance(env.DB, rep.id)).toBe(6000000 + 11000000);
		expect((await listAudit(env.DB)).filter((e) => e.action === "room.sold")).toEqual([]);
	});

	it("charges once for a double tap, and gives the last room to one of two sales at once", async () => {
		const first = await sold();
		const second = await sold({ phone: "0803 000 1108" });

		const results = await Promise.all([
			recordRoomSale(env.DB, first, { payment: "cash", note: "" }, rep, NOW),
			recordRoomSale(env.DB, first, { payment: "cash", note: "" }, rep, NOW),
			recordRoomSale(env.DB, second, { payment: "cash", note: "" }, rep, NOW),
		]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(await repBalance(env.DB, rep.id)).toBe(2 * 6000000 + 5000000);
	});

	it("refuses an unknown payment method or a note over 200 characters", async () => {
		const id = await sold();

		expect(await recordRoomSale(env.DB, id, { payment: "card" as "cash", note: "" }, rep, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["payment"],
		});
		expect(await recordRoomSale(env.DB, id, { payment: "cash", note: "x".repeat(201) }, rep, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["note"],
		});
	});
});

/** One verified online payment of `kobo` on its own paid online Registration. */
async function seedTakings(kobo: number) {
	await seedOnline(crypto.randomUUID(), kobo);
}

/** A paid online Registration `id` and its verified payment of `kobo`, as confirmPayment writes them. */
async function seedOnline(id: string, kobo: number) {
	const reference = `ffa-${id}-1`;
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due, paid_at, created_at, payment_attempts, paystack_reference)
			 VALUES (?1, 'paid', 'online', 'Takings Seed', '2348030001199', 'seed@example.test', ?2, ?3, ?3, 1, ?4)`,
		).bind(id, kobo, NOW, reference),
		env.DB.prepare(
			`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, created_at) VALUES (?1, ?2, 1, ?3, ?4)`,
		).bind(reference, id, kobo, NOW),
		env.DB.prepare(
			`INSERT INTO payments (reference, registration_id, amount_kobo, currency, verified_at, raw) VALUES (?1, ?2, ?3, 'NGN', ?4, '{}')`,
		).bind(reference, id, kobo, NOW),
	]);
}
