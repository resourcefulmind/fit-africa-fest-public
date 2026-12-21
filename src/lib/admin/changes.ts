import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { CANCELLED_TICKET_EMAIL, queueTicketEmails, requeueTicketEmail } from "../outbox/email";
import { newNumberWhatsappSql, queueTicketWhatsapps, requeueTicketWhatsapp } from "../outbox/whatsapp";
import { normalisePhone } from "../phone";
import { placesTakenSql } from "../sales/places";
import { EMAIL, plusOneTicketInsert, readPlusOne, type PlusOneField, type PlusOneInput } from "../sales/plus-one";
import { newTicketCode } from "../sales/ticket-code";

/**
 * Admin changes to a paid Registration's people, allowed while
 * `now < settings.change_deadline_at` (the end of 28 November in Lagos as
 * migrated). Every statement checks the Change Deadline, that the Registration
 * is paid and that the caller is an active Admin in its own WHERE, so a
 * refused change writes nothing; each change is logged in the same batch.
 */

/**
 * Why a change was refused. `closed`: the Change Deadline has passed.
 * `squad`: a Squad member, who never has a Plus-One (ADR 0007).
 */
export type Refusal = "forbidden" | "not-found" | "closed" | "no-plus-one" | "has-plus-one" | "sold-out" | "squad" | "committee";

export type RenameResult = { ok: true } | { ok: false; reason: Refusal } | { ok: false; reason: "invalid"; fields: ["name"] };

export type PlusOneChangeResult =
	/** `ticketCode`: the Plus-One's Ticket, new for them, to send on. */
	| { ok: true; ticketCode: string }
	| { ok: false; reason: Refusal }
	| { ok: false; reason: "invalid"; fields: PlusOneField[] };

/**
 * SQL that is true while changes are open for the caller: `now` before the
 * Change Deadline, the Registration paid and the caller an active Admin.
 * Parameters `?1` now, `?2` the Registration id, `?3` the Admin's staff id.
 */
const OPEN = `?1 < (SELECT change_deadline_at FROM settings WHERE id = 1)
	AND EXISTS (SELECT 1 FROM registrations WHERE id = ?2 AND status = 'paid')
	AND EXISTS (SELECT 1 FROM staff WHERE id = ?3 AND role = 'admin' AND active = 1)`;

const NAME_MAX = 100;

function readName(name: string): string | null {
	const trimmed = name.trim();
	return trimmed.length > 0 && trimmed.length <= NAME_MAX ? trimmed : null;
}

/**
 * Whether the Guest of an online Registration must keep an email: every
 * online Guest but a Squad member other than the Squad Lead, whose email was
 * optional on the Squad form. A Registration's channel and Squad never change,
 * so reading this before the write is safe.
 */
async function emailRequired(db: D1Database, registrationId: string): Promise<boolean> {
	const required = await db
		.prepare(
			`SELECT r.channel = 'online' AND (r.squad_id IS NULL OR q.lead_registration_id = r.id) AS required
			   FROM registrations r LEFT JOIN squads q ON q.id = r.squad_id
			  WHERE r.id = ?1`,
		)
		.bind(registrationId)
		.first<number>("required");
	return required === 1;
}

/** The Ticket of `kind` on the Registration, as an audit subject only the database knows. */
const ticketOf = (registrationId: string, kind: "guest" | "plus_one") => ({
	sql: "(SELECT id FROM tickets WHERE registration_id = ? AND kind = ?)",
	params: [registrationId, kind],
});

/** Changes the Guest's name on the Registration and on their Ticket. The Ticket code stays. */
export async function renameGuest(
	db: D1Database,
	registrationId: string,
	name: string,
	admin: StaffMember,
	now: number,
): Promise<RenameResult> {
	const newName = readName(name);
	if (newName === null) return { ok: false, reason: "invalid", fields: ["name"] };

	const [registration] = await db.batch([
		db.prepare(`UPDATE registrations SET guest_name = ?4 WHERE id = ?2 AND ${OPEN}`).bind(now, registrationId, admin.id, newName),
		db
			.prepare(`UPDATE tickets SET name = ?4 WHERE registration_id = ?2 AND kind = 'guest' AND ${OPEN}`)
			.bind(now, registrationId, admin.id, newName),
		auditAfter(db, {
			by: admin.id,
			action: "ticket.renamed",
			subject: "ticket",
			subjectId: ticketOf(registrationId, "guest"),
			detail: { kind: "guest" },
			now,
		}),
	]);
	if (registration.meta.changes === 1) return { ok: true };
	return { ok: false, reason: await refusal(db, registrationId, admin, now) };
}

/** Corrects the Plus-One's name on their Ticket. Same person, so the Ticket code stays. */
export async function renamePlusOne(
	db: D1Database,
	registrationId: string,
	name: string,
	admin: StaffMember,
	now: number,
): Promise<RenameResult> {
	const newName = readName(name);
	if (newName === null) return { ok: false, reason: "invalid", fields: ["name"] };

	const [ticket] = await db.batch([
		db
			.prepare(`UPDATE tickets SET name = ?4 WHERE registration_id = ?2 AND kind = 'plus_one' AND ${OPEN}`)
			.bind(now, registrationId, admin.id, newName),
		auditAfter(db, {
			by: admin.id,
			action: "ticket.renamed",
			subject: "ticket",
			subjectId: ticketOf(registrationId, "plus_one"),
			detail: { kind: "plus_one" },
			now,
		}),
	]);
	if (ticket.meta.changes === 1) return { ok: true };
	return { ok: false, reason: await refusal(db, registrationId, admin, now) };
}

/** A phone and email as typed on the Admin form: phone required, email empty when none. */
export interface ContactInput {
	phone: string;
	email: string;
}

export type ContactField = "phone" | "email";

export type ContactResult = { ok: true } | { ok: false; reason: Refusal } | { ok: false; reason: "invalid"; fields: ContactField[] };

/**
 * Changes the phone and email of the Guest or the Plus-One, for the same
 * person (a new number, a typo). The Ticket code stays; for someone else, use
 * `swapGuest` or `swapPlusOne`, which give the Ticket a new code. Phone is
 * normalised as on the sale form. A new email address cancels the Ticket's
 * waiting emails and queues one to the new address; an unchanged one touches
 * no email. A new phone number does the same for the WhatsApp message.
 * Logged as `ticket.contact_changed` with only `{kind}`.
 */
export async function changeContact(
	db: D1Database,
	registrationId: string,
	kind: "guest" | "plus_one",
	input: ContactInput,
	admin: StaffMember,
	now: number,
): Promise<ContactResult> {
	const phone = normalisePhone(input.phone);
	const email = input.email.trim().toLowerCase() || null;
	const fields: ContactField[] = [];
	if (phone === null) fields.push("phone");
	if (email !== null && (!EMAIL.test(email) || email.length > 254)) fields.push("email");
	// Email is optional for an Assisted Sale's Guest and a Squad member other than the Lead.
	if (email === null && kind === "guest" && (await emailRequired(db, registrationId))) fields.push("email");
	if (phone === null || fields.length > 0) return { ok: false, reason: "invalid", fields };

	// Parameters: ?1 now, ?2 Registration, ?3 Admin (as in OPEN), ?4 phone, ?5 email, ?6 kind.
	const bind = (sql: string) => db.prepare(sql).bind(now, registrationId, admin.id, phone, email, kind);
	// The Ticket, only while its address is about to change. Read before the
	// Ticket is updated, so it compares the old address with the new one.
	const ticketLosingAddress = `SELECT id FROM tickets WHERE registration_id = ?2 AND kind = ?6 AND email IS NOT ?5 AND ${OPEN}`;
	const ticketUpdate = bind(`UPDATE tickets SET phone = ?4, email = ?5 WHERE registration_id = ?2 AND kind = ?6 AND ${OPEN}`);
	// The same for WhatsApp: a new number gets a fresh message.
	const whatsapp = newNumberWhatsappSql(`SELECT id FROM tickets WHERE registration_id = ?2 AND kind = ?6 AND phone IS NOT ?4 AND ${OPEN}`);

	const results = await db.batch([
		// The drain sends to whatever address the Ticket holds at send time, so
		// a waiting email would go to the new person under the old row: cancel
		// it, and queue one fresh email for the new address, if any.
		bind(
			`UPDATE outbox SET status = 'failed', last_error = '${CANCELLED_TICKET_EMAIL.newAddress}'
			  WHERE channel = 'email' AND status = 'pending' AND ticket_id = (${ticketLosingAddress})`,
		),
		bind(
			`INSERT INTO outbox (channel, ticket_id, template, status, attempts, send_after, created_at)
			 SELECT 'email', id, 'ticket', 'pending', 0, ?1, ?1 FROM (${ticketLosingAddress}) WHERE ?5 IS NOT NULL`,
		),
		bind(whatsapp.cancel),
		bind(whatsapp.queue),
		...(kind === "guest"
			? [bind(`UPDATE registrations SET guest_phone = ?4, guest_email = ?5 WHERE id = ?2 AND ?6 = 'guest' AND ${OPEN}`)]
			: []),
		ticketUpdate,
		auditAfter(db, {
			by: admin.id,
			action: "ticket.contact_changed",
			subject: "ticket",
			subjectId: ticketOf(registrationId, kind),
			detail: { kind },
			now,
		}),
	]);
	if (results[results.length - 2].meta.changes === 1) return { ok: true };
	return { ok: false, reason: await refusal(db, registrationId, admin, now) };
}

/**
 * Adds a Plus-One to a Registration that has none: their Ticket and a second
 * Place, taken in the same UPDATE that checks one is free, so two Admins
 * cannot both take the last Place. Never for a Squad member (ADR 0007).
 */
export async function addPlusOne(
	db: D1Database,
	registrationId: string,
	input: PlusOneInput,
	admin: StaffMember,
	now: number,
): Promise<PlusOneChangeResult> {
	const read = readPlusOne(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };
	const ticketCode = newTicketCode();

	const [registration] = await db.batch([
		db
			.prepare(
				`UPDATE registrations SET has_plus_one = 1
				  WHERE id = ?2 AND has_plus_one = 0 AND squad_id IS NULL AND committee_issue_id IS NULL AND ${OPEN}
				    AND ${placesTakenSql("?1")} + 1 <= (SELECT capacity FROM settings WHERE id = 1)`,
			)
			.bind(now, registrationId, admin.id),
		auditAfter(db, { by: admin.id, action: "plus_one.added", subject: "registration", subjectId: registrationId, now }),
		plusOneTicketInsert(db, registrationId, read.plusOne, ticketCode, now),
		// Last, as in the sale batch: queues the new Plus-One's Ticket email, if they gave an address.
		queueTicketEmails(db, registrationId, now),
		queueTicketWhatsapps(db, registrationId, now),
	]);
	if (registration.meta.changes === 1) return { ok: true, ticketCode };
	return { ok: false, reason: await refusal(db, registrationId, admin, now, { plusOneChange: true, addingPlusOne: true }) };
}

/**
 * Replaces the Plus-One with a different person. The Ticket gets a new code,
 * so the first Plus-One's link stops working, and their Mailing List answer
 * is cleared because it was theirs. The Place stays taken. Never for a Squad
 * member (ADR 0007).
 */
export async function swapPlusOne(
	db: D1Database,
	registrationId: string,
	input: PlusOneInput,
	admin: StaffMember,
	now: number,
): Promise<PlusOneChangeResult> {
	const read = readPlusOne(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };
	const { name, phone, email } = read.plusOne;
	const ticketCode = newTicketCode();

	const [ticket] = await db.batch([
		db
			.prepare(
				`UPDATE tickets
				    SET name = ?4, phone = ?5, email = ?6, code = ?7,
				        mailing_list = 0, mailing_list_at = NULL, mailing_list_source = NULL
				  WHERE registration_id = ?2 AND kind = 'plus_one' AND ${OPEN}
				    AND NOT EXISTS (SELECT 1 FROM registrations WHERE id = ?2 AND squad_id IS NOT NULL)`,
			)
			.bind(now, registrationId, admin.id, name, phone, email, ticketCode),
		auditAfter(db, {
			by: admin.id,
			action: "plus_one.swapped",
			subject: "ticket",
			subjectId: ticketOf(registrationId, "plus_one"),
			now,
		}),
		// The new code exists only if the swap was written.
		...requeueTicketEmail(db, ticketCode, now),
		...requeueTicketWhatsapp(db, ticketCode, now),
	]);
	if (ticket.meta.changes === 1) return { ok: true, ticketCode };
	return { ok: false, reason: await refusal(db, registrationId, admin, now, { plusOneChange: true }) };
}

/** The new Guest as typed on the Admin form: name and phone required, email empty when none. */
export interface GuestInput {
	name: string;
	phone: string;
	email: string;
}

export type GuestSwapField = "name" | ContactField;

export type GuestSwapResult =
	/** `ticketCode`: the new Guest's Ticket, to send on. */
	| { ok: true; ticketCode: string }
	| { ok: false; reason: Refusal }
	| { ok: false; reason: "invalid"; fields: GuestSwapField[] };

/**
 * Replaces the Guest with a different person, for a Guest who sold their
 * Place on. The Registration and the Guest's Ticket take the new name, phone
 * and email; the Ticket gets a new code, so the first Guest's link stops
 * working. Their Mailing List answer is cleared on both, because it was
 * theirs. Waiting emails for the Ticket are cancelled and one is queued to the
 * new address, if any. The Plus-One, the Places and the payment record are
 * untouched. Logged as `guest.swapped` with only `{kind}`.
 */
export async function swapGuest(
	db: D1Database,
	registrationId: string,
	input: GuestInput,
	admin: StaffMember,
	now: number,
): Promise<GuestSwapResult> {
	const name = readName(input.name);
	const phone = normalisePhone(input.phone);
	const email = input.email.trim().toLowerCase() || null;
	const fields: GuestSwapField[] = [];
	if (name === null) fields.push("name");
	if (phone === null) fields.push("phone");
	if (email !== null && (!EMAIL.test(email) || email.length > 254)) fields.push("email");
	// As in changeContact: an online Guest must keep an email, unless a Squad member other than the Lead.
	if (email === null && (await emailRequired(db, registrationId))) fields.push("email");
	if (name === null || phone === null || fields.length > 0) return { ok: false, reason: "invalid", fields };
	const ticketCode = newTicketCode();

	// Parameters: ?1 now, ?2 Registration, ?3 Admin (as in OPEN), ?4 name, ?5 phone, ?6 email, ?7 new code.
	const [, ticket] = await db.batch([
		// The guest list reads the Guest's Mailing List answer from the Registration.
		db
			.prepare(
				`UPDATE registrations
				    SET guest_name = ?4, guest_phone = ?5, guest_email = ?6,
				        mailing_list = 0, mailing_list_at = NULL, mailing_list_source = NULL
				  WHERE id = ?2 AND ${OPEN}`,
			)
			.bind(now, registrationId, admin.id, name, phone, email),
		db
			.prepare(
				`UPDATE tickets
				    SET name = ?4, phone = ?5, email = ?6, code = ?7,
				        mailing_list = 0, mailing_list_at = NULL, mailing_list_source = NULL
				  WHERE registration_id = ?2 AND kind = 'guest' AND ${OPEN}`,
			)
			.bind(now, registrationId, admin.id, name, phone, email, ticketCode),
		auditAfter(db, {
			by: admin.id,
			action: "guest.swapped",
			subject: "ticket",
			subjectId: ticketOf(registrationId, "guest"),
			detail: { kind: "guest" },
			now,
		}),
		// The new code exists only if the swap was written.
		...requeueTicketEmail(db, ticketCode, now),
		...requeueTicketWhatsapp(db, ticketCode, now),
	]);
	if (ticket.meta.changes === 1) return { ok: true, ticketCode };
	return { ok: false, reason: await refusal(db, registrationId, admin, now) };
}

/** Why a change wrote nothing, read after the refusal. Display only: the writes decide. */
async function refusal(
	db: D1Database,
	registrationId: string,
	admin: StaffMember,
	now: number,
	{ plusOneChange = false, addingPlusOne = false } = {},
): Promise<Refusal> {
	const row = await db
		.prepare(
			`SELECT EXISTS (SELECT 1 FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1) AS isAdmin,
			        (SELECT change_deadline_at FROM settings WHERE id = 1) AS deadline,
			        r.id IS NOT NULL AS found,
			        COALESCE(r.has_plus_one, 0) AS hasPlusOne,
			        r.squad_id IS NOT NULL AS inSquad,
			        r.committee_issue_id IS NOT NULL AS committee
			   FROM (SELECT 1) LEFT JOIN registrations r ON r.id = ?2 AND r.status = 'paid'`,
		)
		.bind(admin.id, registrationId)
		.first<{ isAdmin: number; deadline: number; found: number; hasPlusOne: number; inSquad: number; committee: number }>();
	if (!row?.isAdmin) return "forbidden";
	if (!row.found) return "not-found";
	if (plusOneChange && row.inSquad) return "squad";
	// A Committee Guest is one free Place (ADR 0008); a Plus-One would be a second.
	if (addingPlusOne && row.committee) return "committee";
	if (now >= row.deadline) return "closed";
	if (addingPlusOne) return row.hasPlusOne ? "has-plus-one" : "sold-out";
	return row.hasPlusOne ? "not-found" : "no-plus-one";
}
