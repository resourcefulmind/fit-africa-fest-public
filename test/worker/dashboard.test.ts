import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
	activityDetail,
	activityTime,
	adminDashboard,
	arrivedLines,
	enquiriesDetail,
	expectedLine,
	failedEmailDetail,
	headingLine,
	refundsDetail,
	whenInWords,
} from "../../src/lib/admin/dashboard";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { menuCounts } from "../../src/lib/admin/menu";
import { changeContact, renamePlusOne } from "../../src/lib/admin/changes";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { EVENT_DAY_START } from "../../src/lib/event";
import { syncCheckIns } from "../../src/lib/door/checkins";
import { recordHandover, repBalances } from "../../src/lib/handovers";
import { refundsDue } from "../../src/lib/online/refunds";
import { onlineTakings, TAKINGS_WARNING_KOBO } from "../../src/lib/online/takings";
import { CANCELLED_TICKET_EMAIL, drainEmailOutbox, resendTicketEmail } from "../../src/lib/outbox/email";
import { markEnquiryHandled, receiveEnquiry } from "../../src/lib/partners/enquiries";
import { roomAvailability } from "../../src/lib/rooms/rooms";
import { issueCommitteeGuests } from "../../src/lib/committee/issue";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass, sweatPassesCsv } from "../../src/lib/sweat/passes";

// Sunday 15 November 2026, 14:20 in Lagos: two weeks into sales.
const NOW = Date.parse("2026-11-15T14:20:00+01:00");
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const PRICE = 6_000_000;
let n = 0;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM payment_attempts"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM sweat_passes"),
		env.DB.prepare("DELETE FROM handovers"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM partner_enquiries"),
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("UPDATE staff SET active = 0 WHERE role = 'rep'"),
		env.DB.prepare(
			`UPDATE settings SET capacity = 200, price_kobo = ${PRICE}, price_frozen = 0, change_deadline_at = 1795906800000,
			        room_price_kobo = NULL, room_block = NULL, room_cutoff_at = NULL WHERE id = 1`,
		),
	]);
});

async function staff(role: StaffMember["role"], name: string): Promise<StaffMember> {
	const email = `dashboard-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name, role }, NOW - DAY);
	return (await findActiveStaff(env.DB, email))!;
}

/** An online Registration written the way checkout and the webhook leave it. */
async function online(
	status: "paid" | "held" | "expired" | "needs_refund",
	opts: { plusOne?: boolean; room?: boolean; holdEndsAt?: number; name?: string } = {},
): Promise<string> {
	const id = `dash-${++n}`;
	await env.DB.prepare(
		`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, has_plus_one, has_room, amount_due,
		                            paystack_reference, payment_attempts, hold_expires_at, paid_at, created_at)
		 VALUES (?1, ?2, 'online', ?3, '2348030000001', ?4, ?5, ?6, ?7, ?8, 1, ?9, ?10, ?11)`,
	)
		.bind(
			id,
			status,
			opts.name ?? `Online Guest ${n}`,
			`${id}@example.test`,
			opts.plusOne ? 1 : 0,
			opts.room ? 1 : 0,
			PRICE,
			`ffa-${id}-1`,
			opts.holdEndsAt ?? NOW - 10 * MINUTE,
			status === "paid" ? NOW - DAY : null,
			NOW - DAY,
		)
		.run();
	return id;
}

/** A verified Paystack payment against Registration `id`, as `confirmPayment` records it. */
async function payment(id: string, amountKobo: number, at: number, reference = `ffa-${id}-1`, purpose: "ticket" | "room" = "ticket") {
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, purpose, created_at)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
		).bind(reference, id, Number(reference.split("-").at(-1)), amountKobo, purpose, at),
		env.DB.prepare(
			`INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, verified_at, raw)
			 VALUES (?1, ?2, ?3, 'NGN', 'card', ?4, '{}')`,
		).bind(reference, id, amountKobo, at),
	]);
}

async function sell(rep: StaffMember, opts: { plusOne?: boolean; email?: string; name?: string; payment?: "cash" | "transfer" } = {}) {
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name: opts.name ?? `Assisted Guest ${++n}`,
			phone: "0803 000 0002",
			email: opts.email ?? "",
			payment: opts.payment ?? "cash",
			note: "",
			mailingList: false,
			plusOne: opts.plusOne ? { name: `Plus ${n}`, phone: "0803 000 0003", email: "" } : null,
		},
		NOW - DAY,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result;
}

describe("Places", () => {
	it("splits paid Places into Guests and Plus-Ones and by channel, and counts a Hold only while it lasts", async () => {
		const rep = await staff("rep", "Places Rep");
		await online("paid", { plusOne: true });
		await online("paid");
		await sell(rep, { plusOne: true });
		await online("held", { plusOne: true, holdEndsAt: NOW + 10 * MINUTE });
		await online("held", { holdEndsAt: NOW + 25 * MINUTE });
		await online("held", { plusOne: true, holdEndsAt: NOW - MINUTE });
		await online("expired", { plusOne: true });
		await online("needs_refund");

		const { places } = await adminDashboard(env.DB, NOW);
		expect(places).toEqual({
			capacity: 200,
			guests: 3,
			plusOnes: 2,
			sold: 5,
			held: 3,
			holdRegistrations: 2,
			holdEndsAt: NOW + 10 * MINUTE,
			free: 192,
			online: { registrations: 2, places: 3 },
			assisted: { registrations: 1, places: 2 },
			committee: 0,
		});

		// At the instant the first Hold ends it no longer holds anything, as in placesTakenSql.
		const later = (await adminDashboard(env.DB, NOW + 10 * MINUTE)).places;
		expect(later).toMatchObject({ held: 1, holdRegistrations: 1, holdEndsAt: NOW + 25 * MINUTE, free: 194 });
	});

	it("counts Committee Guests on their own line, taking Places but no Assisted Sales, money or Rep balance", async () => {
		const rep = await staff("rep", "Committee Rep");
		const admin = await staff("admin", "Committee Admin");
		await sell(rep, { plusOne: true });
		const issued = await issueCommitteeGuests(
			env.DB,
			{ issueId: crypto.randomUUID(), adminId: admin.id, memberName: "Ada", memberPhone: "0803 555 0201", memberEmail: "", guests: 5 },
			NOW - DAY,
		);
		expect(issued.ok).toBe(true);

		const d = await adminDashboard(env.DB, NOW);
		expect(d.places).toMatchObject({ guests: 6, plusOnes: 1, sold: 7, free: 193, assisted: { registrations: 1, places: 2 }, committee: 5 });
		expect(d.assistedKobo).toBe(PRICE);
		expect(d.reps.map((r) => r.name)).toEqual(["Committee Rep"]);
	});

	it("reads zeros, not nulls, before anything is sold", async () => {
		const d = await adminDashboard(env.DB, NOW);
		expect(d.places).toEqual({
			capacity: 200,
			guests: 0,
			plusOnes: 0,
			sold: 0,
			held: 0,
			holdRegistrations: 0,
			holdEndsAt: null,
			free: 200,
			online: { registrations: 0, places: 0 },
			assisted: { registrations: 0, places: 0 },
			committee: 0,
		});
		expect(d.assistedKobo).toBe(0);
		expect(d.reps).toEqual([]);
		expect(d.refunds).toEqual([]);
		expect(d.enquiries).toEqual({ count: 0, sponsors: 0, vendors: 0, others: 0, latestAt: null });
		expect(d.failedEmails).toEqual([]);
		expect(d.activity).toEqual([]);
	});
});

describe("The Morning Workout", () => {
	it("expects every Ticket holder and every Free Workout Pass holder who has not upgraded", async () => {
		const sweat = async (name: string, phone: string, forMinor = false) => {
			const made = await createSweatPass(env.DB, { name, phone, email: `dash-sweat-${++n}@example.test`, forMinor, mailingList: false }, NOW - DAY);
			if (!made.ok) throw new Error(`setup: ${made.reason}`);
		};
		await sweat("Amaka Sweat", "0803 400 0001");
		await sweat("Tolu Child", "0803 400 0002", true);
		// The Assisted Sale below is paid with this phone, so the pass becomes its Ticket.
		await sweat("Assisted Sweat", "0803 000 0002");
		await sell(await staff("rep", "Morning Rep"), { plusOne: true });

		const { expected } = await adminDashboard(env.DB, NOW);

		expect(expected).toEqual({ tickets: 2, passes: 2, ticketsArrivedSweat: 0, ticketsArrivedRave: 0, passesArrivedSweat: 0 });
		expect(expectedLine(expected)).toBe("Morning Workout expected: 4 (2 with a Ticket, 2 with a Free Workout Pass).");
	});

	it("counts a Free Workout Pass as upgraded only while the Door would, so a cancelled Ticket's pass counts again", async () => {
		const made = await createSweatPass(env.DB, { name: "Femi Sweat", phone: "0803 000 0002", email: `dash-sweat-${++n}@example.test`, forMinor: false, mailingList: false }, NOW - DAY);
		if (!made.ok) throw new Error(`setup: ${made.reason}`);
		// Paid with the pass's phone, so the pass becomes this Ticket.
		const sold = await sell(await staff("rep", "Upgrade Rep"));

		expect((await adminDashboard(env.DB, NOW)).sweatPasses).toEqual({ passes: 1, upgraded: 1 });

		await cancelRegistration(env.DB, sold.registrationId, { note: "Asked on WhatsApp", confirmed: true }, await staff("admin", "Upgrade Admin"), NOW);

		expect((await adminDashboard(env.DB, NOW)).sweatPasses).toEqual({ passes: 1, upgraded: 0 });
		// The CSV linked beside that count says the same.
		expect(await sweatPassesCsv(env.DB)).toContain('"Femi Sweat","0803 000 0002"');
		expect(await sweatPassesCsv(env.DB)).not.toContain("Upgraded to a Ticket");
	});

	it("sets who has Arrived against who is Expected at each half, once anyone has Arrived", async () => {
		const sweat = async (name: string, phone: string) => {
			const made = await createSweatPass(env.DB, { name, phone, email: `dash-sweat-${++n}@example.test`, forMinor: false, mailingList: false }, NOW - DAY);
			if (!made.ok) throw new Error(`setup: ${made.reason}`);
			return made.code;
		};
		const amaka = await sweat("Amaka Sweat", "0803 400 0011");
		await sweat("Bisi Sweat", "0803 400 0012");
		const rep = await staff("rep", "Arrival Rep");
		const sold = await sell(rep, { plusOne: true });
		const door = await staff("door", "Gate Door");

		expect(arrivedLines((await adminDashboard(env.DB, NOW)).expected)).toEqual([]);

		// A Check-in of a cancelled Ticket is nobody Arriving.
		const gone = await sell(rep, { name: "Gone Guest" });
		await cancelRegistration(env.DB, gone.registrationId, { note: "Asked on WhatsApp", confirmed: true }, await staff("admin", "Arrival Admin"), NOW);
		await syncCheckIns(env.DB, door, "dashboard-door-phone", [{ part: "sweat", code: gone.ticketCode, at: EVENT_DAY_START + HOUR }], EVENT_DAY_START + HOUR);

		expect(arrivedLines((await adminDashboard(env.DB, EVENT_DAY_START + HOUR)).expected)).toEqual([]);

		await syncCheckIns(
			env.DB,
			door,
			"dashboard-door-phone",
			[
				{ part: "sweat", code: amaka, at: EVENT_DAY_START + 2 * HOUR },
				{ part: "sweat", code: sold.ticketCode, at: EVENT_DAY_START + 3 * HOUR },
				{ part: "rave", code: sold.ticketCode, at: EVENT_DAY_START + 15 * HOUR },
			],
			EVENT_DAY_START + 15 * HOUR,
		);

		expect(arrivedLines((await adminDashboard(env.DB, EVENT_DAY_START + 15 * HOUR)).expected)).toEqual([
			"Arrived at the Morning Workout: 1 of 2 with a Ticket, 1 of 2 with a Free Workout Pass.",
			"Arrived at The Rave: 1 of 2 with a Ticket.",
		]);
	});
});

describe("Money", () => {
	it("reads Online Takings and the warning exactly as the Takings rule does, on both sides of ₦6,500,000", async () => {
		const id = await online("paid");
		await payment(id, TAKINGS_WARNING_KOBO - 1, NOW - DAY);
		let d = await adminDashboard(env.DB, NOW);
		expect(d.takings).toEqual(await onlineTakings(env.DB));
		expect(d.takings).toMatchObject({ takingsKobo: TAKINGS_WARNING_KOBO - 1, warning: false });

		const other = await online("paid");
		await payment(other, 1, NOW - DAY);
		d = await adminDashboard(env.DB, NOW);
		expect(d.takings).toEqual(await onlineTakings(env.DB));
		expect(d.takings).toMatchObject({ takingsKobo: TAKINGS_WARNING_KOBO, warning: true });
	});

	it("lists Rep balances largest first, keeps a Rep at ₦0, and totals what is still with Reps", async () => {
		const admin = await staff("admin", "Money Admin");
		const most = await staff("rep", "Zara Most");
		const cleared = await staff("rep", "Bola Cleared");
		const none = await staff("rep", "Ade None");
		await sell(most);
		await sell(most);
		await sell(cleared);
		const handed = await recordHandover(
			env.DB,
			{ handoverId: crypto.randomUUID(), repId: cleared.id, amountKobo: PRICE, note: "Cash to Bimpe" },
			admin,
			NOW,
		);
		expect(handed.ok).toBe(true);

		const d = await adminDashboard(env.DB, NOW);
		expect(d.reps).toEqual(await repBalances(env.DB));
		expect(d.reps.map((r) => [r.name, r.sales, r.owedKobo])).toEqual([
			["Zara Most", 2, 2 * PRICE],
			["Ade None", 0, 0],
			["Bola Cleared", 1, 0],
		]);
		expect(none.id).toBe(d.reps[1].repId);
		expect(d.withRepsKobo).toBe(2 * PRICE);
		expect(d.assistedKobo).toBe(3 * PRICE);
	});

	it("counts refunds still to do, oldest first, and leaves out those already refunded", async () => {
		const late = await online("needs_refund", { name: "Kelechi Obi" });
		await payment(late, PRICE, NOW - 2 * DAY);
		const twice = await online("paid", { name: "Twice Payer" });
		await payment(twice, PRICE, NOW - 3 * DAY);
		await payment(twice, PRICE, NOW - DAY, `ffa-${twice}-2`);
		const done = await online("needs_refund", { name: "Already Refunded" });
		await payment(done, PRICE, NOW - 4 * DAY);
		await env.DB.prepare("UPDATE payments SET refunded_at = ?1, refund_note = 'done' WHERE registration_id = ?2").bind(NOW, done).run();

		const d = await adminDashboard(env.DB, NOW);
		const toDo = (await refundsDue(env.DB)).filter((r) => r.refund === null);
		expect(d.refunds).toEqual(toDo);
		expect(d.refunds.map((r) => [r.guestName, r.reason])).toEqual([
			["Kelechi Obi", "late"],
			["Twice Payer", "paid-twice"],
		]);
		expect(await menuCounts(env.DB)).toEqual({ refunds: 2, enquiries: 0 });
		expect(refundsDetail(d.refunds)).toBe(
			"Oldest first: ₦60,000 to Kelechi Obi, paid after the Hold ended and the Places had gone. 1 more after that.",
		);
		expect(refundsDetail(d.refunds.slice(1))).toBe(
			"₦60,000 to Twice Payer, paid a second time for a Registration that already had its Tickets.",
		);
	});
});

describe("Partner enquiries", () => {
	const enquiry = (kind: string, at: number) =>
		receiveEnquiry(
			env.DB,
			{ name: `Partner ${++n}`, email: `p${n}@example.test`, phone: null, organisation: null, kind, message: "Hello." },
			at,
		);

	it("count as new only until an Admin marks them handled", async () => {
		const admin = await staff("admin", "Enquiry Admin");
		const first = await enquiry("sponsor", NOW - 3 * DAY);
		await enquiry("vendor", NOW - DAY);
		await enquiry("sponsor", NOW - 80 * MINUTE);
		if (!first.ok) throw new Error("setup");

		let d = await adminDashboard(env.DB, NOW);
		expect(d.enquiries).toEqual({ count: 3, sponsors: 2, vendors: 1, others: 0, latestAt: NOW - 80 * MINUTE });
		expect(enquiriesDetail(d.enquiries, NOW)).toBe("2 about sponsoring and 1 about a stall; the latest came in today at 13:00.");

		expect(await markEnquiryHandled(env.DB, first.id, admin, NOW)).toEqual({ ok: true });
		d = await adminDashboard(env.DB, NOW);
		expect(d.enquiries).toMatchObject({ count: 2, sponsors: 1, vendors: 1 });
		expect(await menuCounts(env.DB)).toEqual({ refunds: 0, enquiries: 2 });
	});
});

describe("Ticket emails not sent", () => {
	const failing = { send: async () => ({ ok: false as const, status: 422, name: "validation_error" }) };

	it("counts only Ticket emails that failed to send, never ones cancelled on purpose or cleared by a resend", async () => {
		const admin = await staff("admin", "Email Admin");
		const rep = await staff("rep", "Email Rep");

		// Resend refused the address: a genuine failure.
		const refused = await sell(rep, { name: "Femi Adebayo", email: "femi@example.test" });
		const summary = await drainEmailOutbox({ db: env.DB, sender: failing, origin: "https://fitafricafest.com" }, NOW, { maxPerRun: 5 });
		expect(summary.failed).toBe(1);

		// Given up after five tries, then resent: the waiting resend clears it.
		const resent = await sell(rep, { name: "Grace Okon", email: "grace@example.test" });
		await env.DB.prepare(
			`UPDATE outbox SET status = 'failed', attempts = 5, last_error = '500'
			  WHERE ticket_id = (SELECT id FROM tickets WHERE registration_id = ?1)`,
		)
			.bind(resent.registrationId)
			.run();
		expect(await resendTicketEmail(env.DB, resent.ticketCode, admin, NOW)).toBe("queued");

		// The address was taken off the Ticket: its waiting email is cancelled and none replaces it.
		const removed = await sell(rep, { name: "No Email Now", email: "gone@example.test" });
		const contact = await changeContact(env.DB, removed.registrationId, "guest", { phone: "0803 000 0002", email: "" }, admin, NOW);
		expect(contact.ok).toBe(true);

		// Cancelled on purpose when the Ticket changed hands, with the Ticket still holding an address.
		const swapped = await sell(rep, { name: "Swapped Person", email: "swapped@example.test" });
		await env.DB.prepare(
			`UPDATE outbox SET status = 'failed', last_error = ?2 WHERE ticket_id = (SELECT id FROM tickets WHERE registration_id = ?1)`,
		)
			.bind(swapped.registrationId, CANCELLED_TICKET_EMAIL.newPerson)
			.run();

		// A sign-in link and a room link that failed are not Ticket emails.
		await env.DB.prepare(
			`INSERT INTO outbox (channel, template, status, attempts, send_after, created_at, last_error)
			 VALUES ('email', 'signin', 'failed', 1, ?1, ?1, '422 validation_error'),
			        ('email', 'room_link', 'failed', 5, ?1, ?1, '500')`,
		)
			.bind(NOW)
			.run();

		const d = await adminDashboard(env.DB, NOW);
		expect(d.failedEmails).toEqual([
			{ registrationId: refused.registrationId, name: "Femi Adebayo", kind: "guest", email: "femi@example.test", attempts: 1 },
		]);
		expect(failedEmailDetail(d.failedEmails[0])).toBe("Femi Adebayo's Guest Ticket to femi@example.test, not sent after 1 try.");
	});
});

describe("Rooms", () => {
	const rooms = (price: number | null, block: number | null, cutoffAt: number | null) =>
		env.DB.prepare("UPDATE settings SET room_price_kobo = ?1, room_block = ?2, room_cutoff_at = ?3 WHERE id = 1")
			.bind(price, block, cutoffAt)
			.run();

	it("is not offered until a price and a Room Block are set", async () => {
		await rooms(null, 20, null);
		const d = await adminDashboard(env.DB, NOW);
		expect(d.rooms.availability).toEqual({ state: "not-offered" });
		expect(d.rooms.availability).toEqual(await roomAvailability(env.DB, NOW));
	});

	it("is open, sold out or closed by the same rule as the forms, with rooms sold and held counted apart", async () => {
		const cutoff = Date.parse("2026-11-29T00:00:00+01:00");
		await online("paid", { room: true });
		await online("held", { room: true, holdEndsAt: NOW + 5 * MINUTE });
		await online("held", { room: true, holdEndsAt: NOW - MINUTE });
		await online("paid");

		await rooms(8_500_000, 3, cutoff);
		let d = await adminDashboard(env.DB, NOW);
		expect(d.rooms).toEqual({
			availability: { state: "open", priceKobo: 8_500_000, left: 1, cutoffAt: cutoff },
			block: 3,
			sold: 1,
			held: 1,
			cutoffAt: cutoff,
		});
		expect(d.rooms.availability).toEqual(await roomAvailability(env.DB, NOW));

		await rooms(8_500_000, 2, cutoff);
		d = await adminDashboard(env.DB, NOW);
		expect(d.rooms.availability).toEqual({ state: "sold-out", priceKobo: 8_500_000, cutoffAt: cutoff });
		expect(d.rooms.availability).toEqual(await roomAvailability(env.DB, NOW));

		d = await adminDashboard(env.DB, cutoff);
		expect(d.rooms.availability).toEqual({ state: "closed", priceKobo: 8_500_000, cutoffAt: cutoff });
		expect(d.rooms.availability).toEqual(await roomAvailability(env.DB, cutoff));
	});
});

describe("Recent activity", () => {
	it("shows the last 10 audit entries, newest first, with who did it and who it was about read through a join", async () => {
		const admin = await staff("admin", "Opeyemi Stephen");
		const rep = await staff("rep", "Tunde Adeyemi");
		const sale = await sell(rep, { name: "Ibrahim Musa", plusOne: true });
		await recordHandover(env.DB, { handoverId: crypto.randomUUID(), repId: rep.id, amountKobo: PRICE, note: "Cash" }, admin, NOW);
		expect((await renamePlusOne(env.DB, sale.registrationId, "Ada Nwosu", admin, NOW)).ok).toBe(true);
		const expired = await online("expired", { plusOne: true, name: "Late Lagosian" });
		await env.DB.prepare(
			`INSERT INTO audit_log (at, actor_id, action, subject_type, subject_id, detail)
			 VALUES (?1, NULL, 'registration.hold_expired', 'registration', ?2, NULL)`,
		)
			.bind(NOW, expired)
			.run();
		const enquiry = await receiveEnquiry(
			env.DB,
			{ name: "Sade", email: "sade@example.test", phone: null, organisation: "Sample Drinks Ltd", kind: "sponsor", message: "Hi." },
			NOW,
		);
		if (!enquiry.ok) throw new Error("setup");
		await markEnquiryHandled(env.DB, enquiry.id, admin, NOW);

		const { activity } = await adminDashboard(env.DB, NOW);
		const rows = activity.map((a) => [a.action, activityDetail(a), a.actorName ?? "System"]);
		expect(rows).toEqual([
			["enquiry.handled", "Sample Drinks Ltd", "Opeyemi Stephen"],
			["registration.hold_expired", "Late Lagosian: 2 Places released", "System"],
			["ticket.renamed", "Ada Nwosu, Plus-One of Ibrahim Musa", "Opeyemi Stephen"],
			["handover.recorded", "Tunde Adeyemi handed over ₦60,000", "Opeyemi Stephen"],
			["settings.price_frozen", "Ticket price", "Tunde Adeyemi"],
			["sale.recorded", "Ibrahim Musa, with a Plus-One, paid in cash", "Tunde Adeyemi"],
			["staff.added", "Tunde Adeyemi, as Rep", "System"],
			["staff.added", "Opeyemi Stephen, as Admin", "System"],
		]);

		// The names come from the join: the log itself holds none of them.
		const { results } = await env.DB.prepare("SELECT detail FROM audit_log WHERE detail IS NOT NULL").all<{ detail: string }>();
		for (const { detail } of results) {
			for (const name of ["Ibrahim Musa", "Ada Nwosu", "Late Lagosian", "Sample Drinks Ltd", "Tunde Adeyemi"]) {
				expect(detail).not.toContain(name);
			}
		}
	});

	it("keeps only the 10 newest", async () => {
		const statements = Array.from({ length: 12 }, (_, i) =>
			env.DB.prepare(
				`INSERT INTO audit_log (at, actor_id, action, subject_type, subject_id, detail)
				 VALUES (?1, NULL, 'settings.changed', 'setting', 'capacity', ?2)`,
			).bind(NOW + i, JSON.stringify({ from: 200, to: 200 + i })),
		);
		await env.DB.batch(statements);
		const { activity } = await adminDashboard(env.DB, NOW + DAY);
		expect(activity).toHaveLength(10);
		expect(activity.map((a) => activityDetail(a))).toEqual(Array.from({ length: 10 }, (_, i) => `Places, now ${211 - i}`));
	});
});

describe("words", () => {
	it("say the date, the Lagos time and the days to Fit Africa Fest", () => {
		expect(headingLine(NOW, EVENT_DAY_START)).toBe("Sunday 15 November 2026, 14:20 Lagos time. 20 days to Fit Africa Fest.");
		expect(headingLine(EVENT_DAY_START - 1, EVENT_DAY_START)).toBe(
			"Friday 4 December 2026, 23:59 Lagos time. Fit Africa Fest is tomorrow.",
		);
		expect(headingLine(EVENT_DAY_START + 9 * 3_600_000, EVENT_DAY_START)).toBe(
			"Saturday 5 December 2026, 09:00 Lagos time. Fit Africa Fest is today.",
		);
	});

	it("say when, relative to now in Lagos", () => {
		expect(activityTime(NOW - 8 * MINUTE, NOW)).toBe("Today 14:12");
		expect(activityTime(Date.parse("2026-11-14T18:03:00+01:00"), NOW)).toBe("Yesterday 18:03");
		expect(activityTime(Date.parse("2026-11-13T18:03:00+01:00"), NOW)).toBe("Fri 18:03");
		expect(activityTime(Date.parse("2026-11-03T14:00:00+01:00"), NOW)).toBe("3 Nov, 14:00");
		expect(whenInWords(Date.parse("2026-11-14T21:40:00+01:00"), NOW)).toBe("yesterday at 21:40");
		expect(whenInWords(Date.parse("2026-11-12T21:40:00+01:00"), NOW)).toBe("on Thursday at 21:40");
		// Lagos midnight, not UTC midnight, starts a new day.
		expect(activityTime(Date.parse("2026-11-15T00:30:00+01:00"), NOW)).toBe("Today 00:30");
	});
});
