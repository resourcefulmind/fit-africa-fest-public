import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { listGuests } from "../../src/lib/admin/guest-list";
import { listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { repBalance } from "../../src/lib/handovers";
import { confirmPayment } from "../../src/lib/online/confirm";
import { markRefunded, refundsDue } from "../../src/lib/online/refunds";
import { registrationStatus } from "../../src/lib/online/status";
import { failedTicketEmailsStatement, resendTicketEmail, ticketEmailStatus } from "../../src/lib/outbox/email";
import { roomAvailability } from "../../src/lib/rooms/rooms";
import { recordAssistedSale, saleFor, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { placesLeft } from "../../src/lib/sales/places";
import { setPlusOneMailingList } from "../../src/lib/sales/plus-one";
import { repSales } from "../../src/lib/sales/rep-sales";
import { isCancelledTicket, ticketByCode } from "../../src/lib/sales/tickets";
import { paidSquadOnline, SQUAD_SHARE } from "./squad-payments";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const LATER = NOW + 60_000;
// After the Change Deadline (end of 28 November): cancelling has no deadline.
const AFTER_DEADLINE = Date.parse("2026-12-02T10:00:00+01:00");
const CUTOFF = Date.parse("2026-11-30T00:00:00+01:00");
const PRICE = 6_000_000;
let admin: StaffMember;
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM handovers"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM squads"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = ?1, change_deadline_at = 1795906800000,
			        room_price_kobo = 5000000, room_block = 1, room_cutoff_at = ?2 WHERE id = 1`,
		).bind(PRICE, CUTOFF),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "cancel-admin@example.test", name: "Cancel Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "cancel-rep@example.test", name: "Cancel Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "cancel-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "cancel-rep@example.test"))!;
	}
});

const plusOne = { name: "Cancel Plus", phone: "0803 000 0052", email: "cancel.plus@example.test" };
const yes = { note: "Asked on WhatsApp, 3 Nov", confirmed: true };

async function sold(overrides: Partial<SaleInput> = {}) {
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name: "Cancel Guest",
			phone: "0803 000 0051",
			email: "cancel.guest@example.test",
			payment: "cash",
			note: "",
			mailingList: false,
			plusOne,
			...overrides,
		},
		NOW,
	);
	if (!result.ok) throw new Error(`sale refused: ${result.reason}`);
	return result;
}

/** A paid online Registration and its verified payment, as `confirmPayment` writes them. */
async function paidOnline() {
	const id = crypto.randomUUID();
	const reference = `ffa-${id}-1`;
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due, paid_at, created_at, payment_attempts, paystack_reference)
			 VALUES (?1, 'paid', 'online', 'Online Guest', '2348030001288', 'online@example.test', ?2, ?3, ?3, 1, ?4)`,
		).bind(id, PRICE, NOW, reference),
		env.DB.prepare(
			`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, created_at) VALUES (?1, ?2, 1, ?3, ?4)`,
		).bind(reference, id, PRICE, NOW),
		env.DB.prepare(
			`INSERT INTO payments (reference, registration_id, amount_kobo, currency, verified_at, raw) VALUES (?1, ?2, ?3, 'NGN', ?4, '{}')`,
		).bind(reference, id, PRICE, NOW),
		env.DB.prepare(
			`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
			 VALUES (?1, ?2, 'guest', 'Online Guest', '2348030001288', 'online@example.test', 'ONLINEGUESTTICKETCODE23456', ?3)`,
		).bind(crypto.randomUUID(), id, NOW),
	]);
	return { id, reference, code: "ONLINEGUESTTICKETCODE23456" };
}

describe("cancelling a paid Registration for a refund", () => {
	it("stops both Tickets, frees the Places and logs who did it and why", async () => {
		const sale = await sold();
		expect(await placesLeft(env.DB, NOW)).toBe(198);

		expect(await cancelRegistration(env.DB, sale.registrationId, { ...yes, note: "  Asked on WhatsApp, 3 Nov  " }, admin, LATER)).toEqual({
			ok: true,
		});

		for (const code of [sale.ticketCode, sale.plusOneTicketCode!]) {
			expect(await ticketByCode(env.DB, code)).toBeNull();
			expect(await isCancelledTicket(env.DB, code)).toBe(true);
		}
		expect(await placesLeft(env.DB, LATER)).toBe(200);
		expect(await listGuests(env.DB)).toEqual([]);
		expect((await saleFor(env.DB, sale.registrationId, admin))?.cancellation).toEqual({
			at: LATER,
			byName: "Cancel Admin",
			note: "Asked on WhatsApp, 3 Nov",
		});
		const logged = (await listAudit(env.DB, { limit: 50 })).filter((e) => e.action === "registration.cancelled");
		expect(logged).toHaveLength(1);
		expect(logged[0]).toMatchObject({ actorName: "Cancel Admin", subjectId: sale.registrationId });
	});

	it("gives the room back to the Room Block", async () => {
		const sale = await sold({ room: true });
		expect(await roomAvailability(env.DB, NOW)).toMatchObject({ state: "sold-out" });

		await cancelRegistration(env.DB, sale.registrationId, yes, admin, LATER);

		expect(await roomAvailability(env.DB, LATER)).toMatchObject({ state: "open", left: 1 });
	});

	it("cancels the Ticket emails still waiting, without counting them as failed, and refuses a resend", async () => {
		const sale = await sold();
		expect(await ticketEmailStatus(env.DB, sale.ticketCode)).toMatchObject({ state: "waiting" });

		await cancelRegistration(env.DB, sale.registrationId, yes, admin, LATER);

		expect(await ticketEmailStatus(env.DB, sale.ticketCode)).toMatchObject({ state: "failed" });
		expect((await failedTicketEmailsStatement(env.DB).all()).results).toEqual([]);
		expect(await resendTicketEmail(env.DB, sale.ticketCode, admin, LATER)).toBe("not-found");
	});

	it("refuses the Plus-One's Mailing List answer on a cancelled Ticket", async () => {
		const sale = await sold();
		await cancelRegistration(env.DB, sale.registrationId, yes, admin, LATER);

		expect(await setPlusOneMailingList(env.DB, sale.plusOneTicketCode!, true, LATER)).toBe("not-found");
	});

	it("keeps an Assisted Sale in what the Rep owes, marked cancelled in their list", async () => {
		const sale = await sold();
		expect(await repBalance(env.DB, rep.id)).toBe(PRICE);

		await cancelRegistration(env.DB, sale.registrationId, yes, admin, LATER);

		expect(await repBalance(env.DB, rep.id)).toBe(PRICE);
		expect(await repSales(env.DB, rep.id)).toMatchObject([{ registrationId: sale.registrationId, cancelled: true }]);
	});

	it("puts an online payment on the Refunds list as cancelled, for the finance lead to mark refunded", async () => {
		const online = await paidOnline();
		expect(await refundsDue(env.DB)).toEqual([]);

		await cancelRegistration(env.DB, online.id, yes, admin, LATER);

		expect(await refundsDue(env.DB)).toMatchObject([{ reference: online.reference, reason: "cancelled", amountKobo: PRICE, refund: null }]);
		expect(await markRefunded(env.DB, { reference: online.reference, note: "Refunded in Paystack" }, admin, LATER)).toEqual({ ok: true });
		expect(await refundsDue(env.DB)).toMatchObject([{ reference: online.reference, refund: { note: "Refunded in Paystack" } }]);
	});

	it("answers a repeated Paystack notice for a cancelled Registration without asking it to retry", async () => {
		const online = await paidOnline();
		await cancelRegistration(env.DB, online.id, yes, admin, LATER);

		// Already recorded, so Paystack is not called.
		expect(await confirmPayment(env.DB, { secretKey: "sk_test_unused" }, online.reference, LATER)).toEqual({
			outcome: "needs-refund",
			registrationId: online.id,
		});
		expect(await registrationStatus(env.DB, null, online.reference, LATER)).toMatchObject({ state: "cancelled", tickets: [] });
	});

	it("is allowed after the Change Deadline", async () => {
		const sale = await sold();

		expect(await cancelRegistration(env.DB, sale.registrationId, yes, admin, AFTER_DEADLINE)).toEqual({ ok: true });
	});
});

describe("cancelling one member of a paid Squad", () => {
	const ticketCode = async (registrationId: string) =>
		(await env.DB.prepare("SELECT code FROM tickets WHERE registration_id = ?1").bind(registrationId).first<string>("code"))!;

	it("stops only that member's Ticket and lists their Squad share against the Squad's payment", async () => {
		const squad = await paidSquadOnline(NOW);
		const bisi = squad.members[1];

		expect(await cancelRegistration(env.DB, bisi.id, yes, admin, LATER)).toEqual({ ok: true });

		for (const member of squad.members) {
			const working = (await ticketByCode(env.DB, await ticketCode(member.id))) !== null;
			expect([member.name, working]).toEqual([member.name, member.id !== bisi.id]);
		}
		expect(await refundsDue(env.DB)).toMatchObject([
			{ reference: squad.reference, registrationId: bisi.id, reason: "squad-share", amountKobo: SQUAD_SHARE, guestName: "Bisi Two", refund: null },
		]);
	});

	it("lists only the Squad Lead's share when the Lead is cancelled, never the Squad's whole payment", async () => {
		const squad = await paidSquadOnline(NOW);
		const lead = squad.members[0];

		await cancelRegistration(env.DB, lead.id, yes, admin, LATER);

		expect(await refundsDue(env.DB)).toMatchObject([
			{ reference: squad.reference, registrationId: lead.id, reason: "squad-share", amountKobo: SQUAD_SHARE, guestName: "Ada Lead" },
		]);
		expect(await refundsDue(env.DB)).toHaveLength(1);
	});
});

describe("refusing a cancellation", () => {
	it("needs a note and the confirmation, and changes nothing without them", async () => {
		const sale = await sold();

		expect(await cancelRegistration(env.DB, sale.registrationId, { note: "  ", confirmed: false }, admin, LATER)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["note", "confirm"],
		});
		expect(await cancelRegistration(env.DB, sale.registrationId, { note: "x".repeat(201), confirmed: true }, admin, LATER)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["note"],
		});
		expect(await ticketByCode(env.DB, sale.ticketCode)).not.toBeNull();
	});

	it("cancels once, refuses a Rep and an unknown Registration, and logs only the one that happened", async () => {
		const sale = await sold();

		expect(await cancelRegistration(env.DB, sale.registrationId, yes, rep, LATER)).toEqual({ ok: false, reason: "forbidden" });
		expect(await cancelRegistration(env.DB, crypto.randomUUID(), yes, admin, LATER)).toEqual({ ok: false, reason: "not-found" });
		expect(await cancelRegistration(env.DB, sale.registrationId, yes, admin, LATER)).toEqual({ ok: true });
		expect(await cancelRegistration(env.DB, sale.registrationId, yes, admin, LATER + 1)).toEqual({
			ok: false,
			reason: "already-cancelled",
		});
		expect((await listAudit(env.DB, { limit: 50 })).filter((e) => e.action === "registration.cancelled")).toHaveLength(1);
	});
});
