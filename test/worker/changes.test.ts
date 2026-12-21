import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addPlusOne, changeContact, renameGuest, renamePlusOne, swapGuest, swapPlusOne } from "../../src/lib/admin/changes";
import { listGuests } from "../../src/lib/admin/guest-list";
import { listAudit } from "../../src/lib/audit";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { recordAssistedSale, saleFor, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { placesLeft } from "../../src/lib/sales/places";
import { setPlusOneMailingList } from "../../src/lib/sales/plus-one";
import { newTicketCode } from "../../src/lib/sales/ticket-code";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { ticketEmailStatus } from "../../src/lib/outbox/email";
import { paidSquad, squadForm } from "./squad-helpers";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
// The Change Deadline as migrated: changes allowed through 23:59 WAT on 28 November.
const LAST_MOMENT = Date.parse("2026-11-28T23:59:59.999+01:00");
const CLOSED = Date.parse("2026-11-29T00:00:00+01:00");
let admin: StaffMember;
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM squads"),
		env.DB.prepare("UPDATE settings SET capacity = 200, change_deadline_at = 1795906800000 WHERE id = 1"),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "changes-admin@example.test", name: "Changes Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "changes-rep@example.test", name: "Changes Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "changes-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "changes-rep@example.test"))!;
	}
});

const plusOne = { name: "First Plus", phone: "0803 000 0042", email: "first.plus@example.test" };
const newPlusOne = { name: "Second Plus", phone: "0803 000 0043", email: "" };

async function sold(overrides: Partial<SaleInput> = {}) {
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name: "Changes Guest",
			phone: "0803 000 0041",
			email: "",
			payment: "cash",
			note: "",
			mailingList: false,
			...overrides,
		},
		NOW,
	);
	if (!result.ok) throw new Error(`sale refused: ${result.reason}`);
	return result;
}

const view = (registrationId: string) => saleFor(env.DB, registrationId, admin);

/** The audit entries for changes to people, leaving out the sales and staff set up for each test. */
const entries = async () =>
	(await listAudit(env.DB, { limit: 50 })).filter(
		(e) => e.action.startsWith("ticket.") || e.action.startsWith("plus_one.") || e.action.startsWith("guest."),
	);

describe("changing a Guest's name", () => {
	it("renames the Guest on the Registration and on their Ticket, and logs it", async () => {
		const sale = await sold();

		expect(await renameGuest(env.DB, sale.registrationId, "  New Guest  ", admin, NOW)).toEqual({ ok: true });

		expect((await view(sale.registrationId))?.guestName).toBe("New Guest");
		expect((await ticketByCode(env.DB, sale.ticketCode))?.name).toBe("New Guest");
		expect(await entries()).toEqual([
			expect.objectContaining({
				actorId: admin.id,
				action: "ticket.renamed",
				subject: "ticket",
				detail: { kind: "guest" },
			}),
		]);
	});

	it("is allowed at 23:59:59 WAT on 28 November and refused from midnight WAT", async () => {
		const sale = await sold();

		expect(await renameGuest(env.DB, sale.registrationId, "Last Minute", admin, LAST_MOMENT)).toEqual({ ok: true });
		expect(await renameGuest(env.DB, sale.registrationId, "Too Late", admin, CLOSED)).toEqual({ ok: false, reason: "closed" });

		expect((await ticketByCode(env.DB, sale.ticketCode))?.name).toBe("Last Minute");
		expect((await entries()).length).toBe(1);
	});

	it("follows the Change Deadline in the settings", async () => {
		const sale = await sold();
		await env.DB.prepare("UPDATE settings SET change_deadline_at = ?1 WHERE id = 1").bind(NOW).run();

		expect(await renameGuest(env.DB, sale.registrationId, "Too Late", admin, NOW)).toEqual({ ok: false, reason: "closed" });
	});

	it("refuses an empty or overlong name, an unknown Registration, and anyone not an active Admin", async () => {
		const sale = await sold();

		expect(await renameGuest(env.DB, sale.registrationId, "  ", admin, NOW)).toEqual({ ok: false, reason: "invalid", fields: ["name"] });
		expect(await renameGuest(env.DB, sale.registrationId, "x".repeat(101), admin, NOW)).toEqual({ ok: false, reason: "invalid", fields: ["name"] });
		expect(await renameGuest(env.DB, crypto.randomUUID(), "Nobody", admin, NOW)).toEqual({ ok: false, reason: "not-found" });
		expect(await renameGuest(env.DB, sale.registrationId, "By Rep", rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await renameGuest(env.DB, sale.registrationId, "Forged", { ...rep, role: "admin" }, NOW)).toEqual({
			ok: false,
			reason: "forbidden",
		});
		expect((await view(sale.registrationId))?.guestName).toBe("Changes Guest");
	});
});

describe("changing a Plus-One's name", () => {
	it("renames the Plus-One's Ticket and keeps its code", async () => {
		const sale = await sold({ plusOne });

		expect(await renamePlusOne(env.DB, sale.registrationId, "First Plus Corrected", admin, NOW)).toEqual({ ok: true });

		expect(await ticketByCode(env.DB, sale.plusOneTicketCode!)).toMatchObject({ kind: "plus_one", name: "First Plus Corrected" });
		expect((await ticketByCode(env.DB, sale.ticketCode))?.name).toBe("Changes Guest");
		expect(await entries()).toEqual([expect.objectContaining({ action: "ticket.renamed", detail: { kind: "plus_one" } })]);
	});

	it("is refused without a Plus-One, and after the Change Deadline", async () => {
		const alone = await sold();
		const withPlusOne = await sold({ plusOne });

		expect(await renamePlusOne(env.DB, alone.registrationId, "Nobody", admin, NOW)).toEqual({ ok: false, reason: "no-plus-one" });
		expect(await renamePlusOne(env.DB, withPlusOne.registrationId, "Late", admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect(await renamePlusOne(env.DB, withPlusOne.registrationId, "In Time", admin, LAST_MOMENT)).toEqual({ ok: true });
	});
});

describe("adding a Plus-One", () => {
	it("issues the Plus-One's Ticket and takes a second Place", async () => {
		const sale = await sold();
		const before = await placesLeft(env.DB, NOW);

		const result = await addPlusOne(env.DB, sale.registrationId, plusOne, admin, NOW);

		expect(result).toEqual({ ok: true, ticketCode: expect.stringMatching(/^[A-Z2-7]{26}$/) });
		const code = (result as { ticketCode: string }).ticketCode;
		expect(await ticketByCode(env.DB, code)).toMatchObject({ kind: "plus_one", name: "First Plus" });
		expect((await view(sale.registrationId))?.plusOne).toEqual({
			name: "First Plus",
			phone: "2348030000042",
			email: "first.plus@example.test",
			ticketCode: code,
		});
		expect(await placesLeft(env.DB, NOW)).toBe(before - 1);
		// Their Ticket is emailed to them like any other.
		expect(await ticketEmailStatus(env.DB, code)).toMatchObject({ state: "waiting" });
		expect(await entries()).toEqual([
			expect.objectContaining({ action: "plus_one.added", subject: "registration", subjectId: sale.registrationId }),
		]);
	});

	it("is refused when no Place is free, and writes nothing", async () => {
		const sale = await sold();
		await env.DB.prepare("UPDATE settings SET capacity = 1 WHERE id = 1").run();

		expect(await addPlusOne(env.DB, sale.registrationId, plusOne, admin, NOW)).toEqual({ ok: false, reason: "sold-out" });

		expect((await view(sale.registrationId))?.plusOne).toBeNull();
		expect(await entries()).toEqual([]);
	});

	it("takes the last Place once when two Admins race for it", async () => {
		const first = await sold();
		const second = await sold();
		await env.DB.prepare("UPDATE settings SET capacity = 3 WHERE id = 1").run();

		const results = await Promise.all([
			addPlusOne(env.DB, first.registrationId, plusOne, admin, NOW),
			addPlusOne(env.DB, second.registrationId, newPlusOne, admin, NOW),
		]);

		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "sold-out" }]);
		expect(await placesLeft(env.DB, NOW)).toBe(0);
	});

	it("is refused when the Guest already has a Plus-One, after the Change Deadline, and for bad details", async () => {
		const withPlusOne = await sold({ plusOne });
		const alone = await sold();

		expect(await addPlusOne(env.DB, withPlusOne.registrationId, newPlusOne, admin, NOW)).toEqual({
			ok: false,
			reason: "has-plus-one",
		});
		expect(await addPlusOne(env.DB, alone.registrationId, newPlusOne, admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect(await addPlusOne(env.DB, alone.registrationId, { name: "", phone: "12", email: "x" }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["plusOneName", "plusOnePhone", "plusOneEmail"],
		});
		expect((await addPlusOne(env.DB, alone.registrationId, newPlusOne, admin, LAST_MOMENT)).ok).toBe(true);
	});
});

describe("swapping a Plus-One", () => {
	it("gives the new Plus-One a new Ticket code, retires the old one, and keeps the Places", async () => {
		const sale = await sold({ plusOne });
		await setPlusOneMailingList(env.DB, sale.plusOneTicketCode!, true, NOW);
		const before = await placesLeft(env.DB, NOW);

		const result = await swapPlusOne(env.DB, sale.registrationId, newPlusOne, admin, NOW);

		expect(result).toEqual({ ok: true, ticketCode: expect.stringMatching(/^[A-Z2-7]{26}$/) });
		const code = (result as { ticketCode: string }).ticketCode;
		expect(code).not.toBe(sale.plusOneTicketCode);
		expect(await ticketByCode(env.DB, sale.plusOneTicketCode!)).toBeNull();
		// The first Plus-One's Mailing List answer was theirs, not the new person's.
		expect(await ticketByCode(env.DB, code)).toEqual({ code, kind: "plus_one", name: "Second Plus", mailingList: false, room: false, paidWithCode: null, squad: null });
		expect((await view(sale.registrationId))?.plusOne).toMatchObject({ phone: "2348030000043", email: null });
		expect(await placesLeft(env.DB, NOW)).toBe(before);
		expect((await entries()).filter((e) => e.action === "plus_one.swapped")).toEqual([
			expect.objectContaining({ actorId: admin.id, subject: "ticket" }),
		]);
	});

	it("emails the new Plus-One their Ticket, and never sends a waiting email to the one they replaced", async () => {
		const sale = await sold({ plusOne });
		expect(await ticketEmailStatus(env.DB, sale.plusOneTicketCode!)).toMatchObject({ state: "waiting" });

		const withEmail = await swapPlusOne(env.DB, sale.registrationId, { ...newPlusOne, email: "second@example.test" }, admin, NOW);
		const code = (withEmail as { ticketCode: string }).ticketCode;
		const queued = await env.DB.prepare(
			`SELECT o.status, t.email FROM outbox o JOIN tickets t ON t.id = o.ticket_id WHERE t.code = ?1 AND o.channel = 'email' ORDER BY o.id`,
		)
			.bind(code)
			.all();
		// The first Plus-One's unsent email is cancelled; one email waits for the new address.
		expect(queued.results).toEqual([
			{ status: "failed", email: "second@example.test" },
			{ status: "pending", email: "second@example.test" },
		]);

		const noEmail = await swapPlusOne(env.DB, sale.registrationId, newPlusOne, admin, NOW);
		expect(await ticketEmailStatus(env.DB, (noEmail as { ticketCode: string }).ticketCode)).toMatchObject({ state: "failed" });
		const waiting = await env.DB.prepare(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'pending' AND channel = 'email'`).first<number>("n");
		expect(waiting).toBe(0);
	});

	it("is refused without a Plus-One, and after the Change Deadline", async () => {
		const alone = await sold();
		const withPlusOne = await sold({ plusOne });

		expect(await swapPlusOne(env.DB, alone.registrationId, newPlusOne, admin, NOW)).toEqual({ ok: false, reason: "no-plus-one" });
		expect(await swapPlusOne(env.DB, withPlusOne.registrationId, newPlusOne, admin, CLOSED)).toEqual({
			ok: false,
			reason: "closed",
		});
		expect((await swapPlusOne(env.DB, withPlusOne.registrationId, newPlusOne, admin, LAST_MOMENT)).ok).toBe(true);
	});
});

describe("swapping the Guest for someone they sold their Place to", () => {
	const newGuest = { name: "  Second Guest  ", phone: "+234 803 000 0071", email: " Second.Guest@Example.test " };
	const guestRow = async (registrationId: string) =>
		(await listGuests(env.DB)).find((p) => p.registrationId === registrationId && p.kind === "guest");

	it("gives the new Guest a new Ticket code, retires the old one, and keeps the Plus-One and the Places", async () => {
		const sale = await sold({ email: "first.guest@example.test", plusOne });
		const before = await placesLeft(env.DB, NOW);

		const result = await swapGuest(env.DB, sale.registrationId, newGuest, admin, NOW);

		expect(result).toEqual({ ok: true, ticketCode: expect.stringMatching(/^[A-Z2-7]{26}$/) });
		const code = (result as { ticketCode: string }).ticketCode;
		expect(code).not.toBe(sale.ticketCode);
		// The Ticket page at /t/<code> finds its Ticket with ticketByCode: the old link now finds nothing.
		expect(await ticketByCode(env.DB, sale.ticketCode)).toBeNull();
		expect(await ticketByCode(env.DB, code)).toMatchObject({ code, kind: "guest", name: "Second Guest" });
		expect(await view(sale.registrationId)).toMatchObject({
			guestName: "Second Guest",
			guestPhone: "2348030000071",
			guestEmail: "second.guest@example.test",
			ticketCode: code,
			plusOne: { name: "First Plus", ticketCode: sale.plusOneTicketCode },
		});
		expect(await guestRow(sale.registrationId)).toMatchObject({ name: "Second Guest", phone: "2348030000071" });
		expect(await placesLeft(env.DB, NOW)).toBe(before);
		const logged = (await entries()).filter((e) => e.action === "guest.swapped");
		expect(logged).toEqual([expect.objectContaining({ actorId: admin.id, subject: "ticket", detail: { kind: "guest" } })]);
		expect(JSON.stringify(logged)).not.toMatch(/Second|0071|second\.guest|first\.guest/);
	});

	it("clears the first Guest's Mailing List answer, which was theirs, not the new Guest's", async () => {
		const sale = await sold({ mailingList: true });
		expect((await guestRow(sale.registrationId))?.mailingList).toBe(true);

		await swapGuest(env.DB, sale.registrationId, newGuest, admin, NOW);

		expect((await guestRow(sale.registrationId))?.mailingList).toBe(false);
		const stored = await env.DB.prepare(
			`SELECT r.mailing_list, r.mailing_list_at, r.mailing_list_source,
			        t.mailing_list AS ticket_list, t.mailing_list_at AS ticket_at, t.mailing_list_source AS ticket_source
			   FROM registrations r JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest' WHERE r.id = ?1`,
		)
			.bind(sale.registrationId)
			.first();
		expect(stored).toEqual({
			mailing_list: 0,
			mailing_list_at: null,
			mailing_list_source: null,
			ticket_list: 0,
			ticket_at: null,
			ticket_source: null,
		});
	});

	it("emails the new Guest their Ticket, and never sends a waiting email to the Guest they replaced", async () => {
		const sale = await sold({ email: "first.guest@example.test", plusOne });
		expect(await emailsFor(sale.ticketCode)).toEqual([{ status: "pending", lastError: null }]);

		const withEmail = await swapGuest(env.DB, sale.registrationId, newGuest, admin, NOW);
		const code = (withEmail as { ticketCode: string }).ticketCode;
		const queued = await env.DB.prepare(
			`SELECT o.status, t.email FROM outbox o JOIN tickets t ON t.id = o.ticket_id WHERE t.code = ?1 AND o.channel = 'email' ORDER BY o.id`,
		)
			.bind(code)
			.all();
		// The first Guest's unsent email is cancelled; one email waits for the new address.
		expect(queued.results).toEqual([
			{ status: "failed", email: "second.guest@example.test" },
			{ status: "pending", email: "second.guest@example.test" },
		]);
		// The Plus-One's own email is left alone.
		expect(await emailsFor(sale.plusOneTicketCode!)).toEqual([{ status: "pending", lastError: null }]);

		// An Assisted Sale's Guest may have no email: the waiting one is cancelled and nothing is queued.
		const noEmail = await swapGuest(env.DB, sale.registrationId, { ...newGuest, email: "" }, admin, NOW);
		expect(await emailsFor((noEmail as { ticketCode: string }).ticketCode)).toEqual([
			{ status: "failed", lastError: expect.any(String) },
			{ status: "failed", lastError: expect.any(String) },
		]);
	});

	it("is allowed at 23:59:59 WAT on 28 November and refused from midnight WAT, writing nothing", async () => {
		const sale = await sold({ email: "first.guest@example.test" });

		expect(await swapGuest(env.DB, sale.registrationId, newGuest, admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect(await ticketByCode(env.DB, sale.ticketCode)).toMatchObject({ name: "Changes Guest" });
		expect((await view(sale.registrationId))?.guestEmail).toBe("first.guest@example.test");
		expect(await emailsFor(sale.ticketCode)).toEqual([{ status: "pending", lastError: null }]);
		expect(await entries()).toEqual([]);

		expect((await swapGuest(env.DB, sale.registrationId, newGuest, admin, LAST_MOMENT)).ok).toBe(true);
	});

	it("follows the Change Deadline in the settings", async () => {
		const sale = await sold();
		await env.DB.prepare("UPDATE settings SET change_deadline_at = ?1 WHERE id = 1").bind(NOW).run();

		expect(await swapGuest(env.DB, sale.registrationId, newGuest, admin, NOW)).toEqual({ ok: false, reason: "closed" });
	});

	it("refuses bad details, an unknown Registration and anyone not an active Admin", async () => {
		const sale = await sold();

		expect(await swapGuest(env.DB, sale.registrationId, { name: " ", phone: "12345", email: "not-an-email" }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["name", "phone", "email"],
		});
		expect(await swapGuest(env.DB, crypto.randomUUID(), newGuest, admin, NOW)).toEqual({ ok: false, reason: "not-found" });
		expect(await swapGuest(env.DB, sale.registrationId, newGuest, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await swapGuest(env.DB, sale.registrationId, newGuest, { ...rep, role: "admin" }, NOW)).toEqual({
			ok: false,
			reason: "forbidden",
		});
		expect(await ticketByCode(env.DB, sale.ticketCode)).toMatchObject({ name: "Changes Guest" });
		expect(await entries()).toEqual([]);
	});

	it("keeps an email for a Guest who registered online, where email is required", async () => {
		const id = crypto.randomUUID();
		const code = newTicketCode();
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, has_plus_one, amount_due, paid_at, created_at)
				 VALUES (?1, 'paid', 'online', 'Online Guest', '2348030000072', 'online@example.test', 0, 6000000, ?2, ?2)`,
			).bind(id, NOW),
			env.DB.prepare(
				`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
				 VALUES (?1, ?2, 'guest', 'Online Guest', '2348030000072', 'online@example.test', ?3, ?4)`,
			).bind(crypto.randomUUID(), id, code, NOW),
		]);

		expect(await swapGuest(env.DB, id, { ...newGuest, email: "  " }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["email"],
		});
		expect(await ticketByCode(env.DB, code)).toMatchObject({ name: "Online Guest" });

		expect((await swapGuest(env.DB, id, newGuest, admin, NOW)).ok).toBe(true);
		expect((await view(id))?.guestEmail).toBe("second.guest@example.test");
	});
});

/** The guest list rows for one Registration: what the Door, WhatsApp and the CSV read. */
const people = async (registrationId: string) =>
	(await listGuests(env.DB))
		.filter((p) => p.registrationId === registrationId)
		.map(({ kind, phone, email }) => ({ kind, phone, email }));

describe("changing a Guest's or Plus-One's phone and email", () => {
	it("gives the Guest a new phone, normalised like the sale form, on the Registration and their Ticket, and logs it without the number", async () => {
		const sale = await sold();

		expect(
			await changeContact(env.DB, sale.registrationId, "guest", { phone: "+234 (803) 000-0051", email: "" }, admin, NOW),
		).toEqual({ ok: true });

		expect((await view(sale.registrationId))?.guestPhone).toBe("2348030000051");
		expect(await people(sale.registrationId)).toEqual([{ kind: "guest", phone: "2348030000051", email: null }]);
		const logged = await entries();
		expect(logged).toEqual([
			expect.objectContaining({ actorId: admin.id, action: "ticket.contact_changed", subject: "ticket", detail: { kind: "guest" } }),
		]);
		expect(JSON.stringify(logged)).not.toContain("0051");
	});

	it("sends the Ticket email to the new address once the old owner's is cancelled, so a seller never gets the buyer's Ticket", async () => {
		const sale = await sold({ email: "seller@example.test" });
		expect(await ticketEmailStatus(env.DB, sale.ticketCode)).toMatchObject({ state: "waiting" });

		const result = await changeContact(
			env.DB,
			sale.registrationId,
			"guest",
			{ phone: "0803 000 0052", email: " Buyer@Example.test " },
			admin,
			NOW,
		);

		expect(result).toEqual({ ok: true });
		expect((await view(sale.registrationId))?.guestEmail).toBe("buyer@example.test");
		expect(await emailsFor(sale.ticketCode)).toEqual([
			{ status: "failed", lastError: expect.any(String) },
			{ status: "pending", lastError: null },
		]);
		// The Ticket link stays the same.
		expect((await ticketByCode(env.DB, sale.ticketCode))?.name).toBe("Changes Guest");
	});

	it("changes only the Plus-One's details, queues nothing when the address stays, and cancels without queuing when it is removed", async () => {
		const sale = await sold({ email: "guest@example.test", plusOne });
		const plusOneCode = sale.plusOneTicketCode!;

		// A new phone, same address: the waiting email stays as it is.
		expect(
			await changeContact(env.DB, sale.registrationId, "plus_one", { phone: "0803 000 0053", email: "first.plus@example.test" }, admin, NOW),
		).toEqual({ ok: true });
		expect(await emailsFor(plusOneCode)).toEqual([{ status: "pending", lastError: null }]);

		// No address any more: nothing waits to go to the old one, and nothing new is queued.
		expect(await changeContact(env.DB, sale.registrationId, "plus_one", { phone: "0803 000 0053", email: "" }, admin, NOW)).toEqual({
			ok: true,
		});
		expect(await emailsFor(plusOneCode)).toEqual([{ status: "failed", lastError: expect.any(String) }]);

		expect(await people(sale.registrationId)).toEqual([
			{ kind: "guest", phone: "2348030000041", email: "guest@example.test" },
			{ kind: "plus_one", phone: "2348030000053", email: null },
		]);
		expect(await emailsFor(sale.ticketCode)).toEqual([{ status: "pending", lastError: null }]);
		expect((await view(sale.registrationId))?.plusOne?.ticketCode).toBe(plusOneCode);
		expect((await entries()).map((e) => e.detail)).toEqual([{ kind: "plus_one" }, { kind: "plus_one" }]);
	});

	it("is allowed at 23:59:59 WAT on 28 November and refused from midnight WAT, touching no email", async () => {
		const sale = await sold({ email: "seller@example.test", plusOne });
		const late = { phone: "0803 000 0054", email: "late@example.test" };

		expect(await changeContact(env.DB, sale.registrationId, "guest", late, admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect(await changeContact(env.DB, sale.registrationId, "plus_one", late, admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect((await view(sale.registrationId))?.guestEmail).toBe("seller@example.test");
		expect(await emailsFor(sale.ticketCode)).toEqual([{ status: "pending", lastError: null }]);
		expect(await entries()).toEqual([]);

		expect(await changeContact(env.DB, sale.registrationId, "guest", late, admin, LAST_MOMENT)).toEqual({ ok: true });
	});

	it("refuses bad details, a missing Plus-One, an unknown Registration and anyone not an active Admin", async () => {
		const sale = await sold();
		const good = { phone: "0803 000 0055", email: "" };

		expect(await changeContact(env.DB, sale.registrationId, "guest", { phone: "12345", email: "not-an-email" }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["phone", "email"],
		});
		expect(await changeContact(env.DB, sale.registrationId, "plus_one", good, admin, NOW)).toEqual({ ok: false, reason: "no-plus-one" });
		expect(await changeContact(env.DB, crypto.randomUUID(), "guest", good, admin, NOW)).toEqual({ ok: false, reason: "not-found" });
		expect(await changeContact(env.DB, sale.registrationId, "guest", good, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await changeContact(env.DB, sale.registrationId, "guest", good, { ...rep, role: "admin" }, NOW)).toEqual({
			ok: false,
			reason: "forbidden",
		});
		expect((await view(sale.registrationId))?.guestPhone).toBe("2348030000041");
	});

	it("keeps an email for a Guest who registered online, where email is required", async () => {
		// A paid online Registration and its Guest Ticket, as ticket #8 will write them.
		const id = crypto.randomUUID();
		await env.DB.batch([
			env.DB.prepare(
				`INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, has_plus_one, amount_due, paid_at, created_at)
				 VALUES (?1, 'paid', 'online', 'Online Guest', '2348030000056', 'online@example.test', 0, 6000000, ?2, ?2)`,
			).bind(id, NOW),
			env.DB.prepare(
				`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
				 VALUES (?1, ?2, 'guest', 'Online Guest', '2348030000056', 'online@example.test', ?3, ?4)`,
			).bind(crypto.randomUUID(), id, newTicketCode(), NOW),
		]);

		expect(await changeContact(env.DB, id, "guest", { phone: "0803 000 0056", email: "" }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["email"],
		});
		expect(await changeContact(env.DB, id, "guest", { phone: "0803 000 0056", email: "new.online@example.test" }, admin, NOW)).toEqual({
			ok: true,
		});
		expect((await view(id))?.guestEmail).toBe("new.online@example.test");
	});
});

describe("a Squad member", () => {
	// A Squad has no Plus-Ones (ADR 0007); its members' names and contacts change as every Guest's do.
	const squad = () => paidSquad(env.DB, squadForm(`Squad ${crypto.randomUUID().slice(0, 8)}`), NOW);

	it("cannot be given a Plus-One, and nothing is written", async () => {
		const { memberIds } = await squad();
		const before = await placesLeft(env.DB, NOW);

		expect(await addPlusOne(env.DB, memberIds[1], plusOne, admin, NOW)).toEqual({ ok: false, reason: "squad" });
		expect(await addPlusOne(env.DB, memberIds[0], plusOne, admin, NOW)).toEqual({ ok: false, reason: "squad" });

		expect((await view(memberIds[1]))?.plusOne).toBeNull();
		expect(await placesLeft(env.DB, NOW)).toBe(before);
		expect(await entries()).toEqual([]);
	});

	it("cannot have a Plus-One swapped in", async () => {
		const { memberIds } = await squad();

		expect(await swapPlusOne(env.DB, memberIds[2], newPlusOne, admin, NOW)).toEqual({ ok: false, reason: "squad" });
		expect(await entries()).toEqual([]);
	});

	it("can have their name changed until the Change Deadline, as every Guest", async () => {
		const { memberIds } = await squad();

		expect(await renameGuest(env.DB, memberIds[1], "Bisi Corrected", admin, LAST_MOMENT)).toEqual({ ok: true });
		expect(await renameGuest(env.DB, memberIds[1], "Too Late", admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect((await view(memberIds[1]))?.guestName).toBe("Bisi Corrected");
	});

	it("can have their phone and email changed until the Change Deadline, with no email unless they are the Lead", async () => {
		const { memberIds } = await squad();

		expect(await changeContact(env.DB, memberIds[1], "guest", { phone: "0803 000 0071", email: "" }, admin, LAST_MOMENT)).toEqual({ ok: true });
		expect(await changeContact(env.DB, memberIds[2], "guest", { phone: "0803 000 0072", email: "chidi@example.test" }, admin, LAST_MOMENT)).toEqual({
			ok: true,
		});
		// The Lead keeps an email: Paystack's receipt and the Squad's Tickets went to it.
		expect(await changeContact(env.DB, memberIds[0], "guest", { phone: "0803 000 0070", email: "" }, admin, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["email"],
		});
		expect(await changeContact(env.DB, memberIds[3], "guest", { phone: "0803 000 0073", email: "" }, admin, CLOSED)).toEqual({
			ok: false,
			reason: "closed",
		});

		expect(await view(memberIds[1])).toMatchObject({ guestPhone: "2348030000071", guestEmail: null });
		expect(await view(memberIds[2])).toMatchObject({ guestPhone: "2348030000072", guestEmail: "chidi@example.test" });
	});

	it("can be swapped for someone they sold their Place to until the Change Deadline, with no email unless they are the Lead", async () => {
		const { memberIds } = await squad();
		const buyer = { name: "New Member", phone: "0803 000 0074", email: "" };

		expect(await swapGuest(env.DB, memberIds[4], buyer, admin, LAST_MOMENT)).toEqual({ ok: true, ticketCode: expect.any(String) });
		expect(await swapGuest(env.DB, memberIds[3], buyer, admin, CLOSED)).toEqual({ ok: false, reason: "closed" });
		expect(await swapGuest(env.DB, memberIds[0], buyer, admin, NOW)).toEqual({ ok: false, reason: "invalid", fields: ["email"] });
		expect((await view(memberIds[4]))?.guestName).toBe("New Member");
	});
});

/** Every Ticket email row for the Ticket with `code`, oldest first. The drain reads the Ticket's current address at send time. */
const emailsFor = async (code: string) =>
	(
		await env.DB.prepare(
			`SELECT o.status, o.last_error AS lastError FROM outbox o JOIN tickets t ON t.id = o.ticket_id
			  WHERE t.code = ?1 AND o.channel = 'email' ORDER BY o.id`,
		)
			.bind(code)
			.all()
	).results;
