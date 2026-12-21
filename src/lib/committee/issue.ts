import { auditAfter } from "../audit";
import { queueTicketEmails } from "../outbox/email";
import { normalisePhone } from "../phone";
import { guestTicketInsert, UUID } from "../sales/assisted-sale";
import { placesLeft, placesTakenSql } from "../sales/places";
import { newTicketCode } from "../sales/ticket-code";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_COMMITTEE_GUESTS = 10;

/** What an Admin enters to issue a committee member's guests, as typed. */
export interface CommitteeInput {
	/** Made when the form was shown, so pressing twice issues once. */
	issueId: string;
	adminId: number;
	memberName: string;
	memberPhone: string;
	/** Optional: empty when the member gave none, so the Tickets go by WhatsApp only. */
	memberEmail: string;
	guests: number;
}

export type CommitteeField = "issueId" | "memberName" | "memberPhone" | "memberEmail" | "guests";

export interface IssuedTicket {
	registrationId: string;
	name: string;
	code: string;
}

export type CommitteeResult =
	| { ok: true; issueId: string; tickets: IssuedTicket[] }
	| { ok: false; reason: "sold-out"; placesLeft: number }
	| { ok: false; reason: "invalid"; fields: CommitteeField[] };

/** "Ada's Guest 3": a Committee Guest's name until an Admin renames them. */
export const committeeGuestName = (member: string, number: number) => `${member}'s Guest ${number}`;

/**
 * Issues a committee member's Committee Guests (docs/specs/committee-guests.md,
 * ADR 0008): one ₦0 `paid` assisted Registration and Guest Ticket per guest,
 * under the issuing Admin, all on the member's phone and email. One batch: the
 * Committee Issue is written only if its id is new and every guest has a Place
 * at that moment, and the Registrations only if this batch wrote it. No price
 * freeze, no Promoter Code, and no Free Workout Pass upgrade, since the phone is
 * the member's, not the guest's.
 */
export async function issueCommitteeGuests(db: D1Database, input: CommitteeInput, now: number): Promise<CommitteeResult> {
	const memberName = input.memberName.trim().replace(/\s+/g, " ");
	const phone = normalisePhone(input.memberPhone);
	const email = input.memberEmail.trim().toLowerCase() || null;
	const fields: CommitteeField[] = [];
	if (!UUID.test(input.issueId)) fields.push("issueId");
	if (memberName.length === 0 || memberName.length > 60) fields.push("memberName");
	if (phone === null) fields.push("memberPhone");
	if (email !== null && (!EMAIL.test(email) || email.length > 254)) fields.push("memberEmail");
	if (!Number.isInteger(input.guests) || input.guests < 1 || input.guests > MAX_COMMITTEE_GUESTS) fields.push("guests");
	if (fields.length > 0 || phone === null) return { ok: false, reason: "invalid", fields };

	// Numbering carries on from the member's earlier issues, cancelled guests included, so no name repeats.
	const issuedBefore =
		(await db
			.prepare(
				`SELECT COUNT(*) AS n FROM registrations r JOIN committee_issues c ON c.id = r.committee_issue_id
				  WHERE c.member_phone = ?1 AND lower(c.member_name) = lower(?2)`,
			)
			.bind(phone, memberName)
			.first<number>("n")) ?? 0;
	const guests = Array.from({ length: input.guests }, (_, i) => ({
		id: crypto.randomUUID(),
		name: committeeGuestName(memberName, issuedBefore + i + 1),
		code: newTicketCode(),
	}));

	const [written] = await db.batch([
		db
			.prepare(
				`INSERT INTO committee_issues (id, member_name, member_phone, member_email, guests, issued_by, created_at)
				 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
				   FROM settings s
				  WHERE s.id = 1
				    AND NOT EXISTS (SELECT 1 FROM committee_issues WHERE id = ?1)
				    AND ${placesTakenSql("?7")} + ?5 <= s.capacity`,
			)
			.bind(input.issueId, memberName, phone, email, input.guests, input.adminId, now),
		...guests.flatMap((g) => [
			db
				.prepare(
					`INSERT INTO registrations
					   (id, status, channel, rep_id, guest_name, guest_phone, guest_email, has_plus_one, amount_due,
					    payment_method, payment_note, paid_at, mailing_list, created_at, has_room,
					    discount_kobo, ticket_kobo, committee_issue_id)
					 SELECT ?1, 'paid', 'assisted', ?2, ?3, ?4, ?5, 0, 0,
					        'cash', 'Committee Guest', ?6, 0, ?6, 0,
					        0, 0, ?7
					  WHERE EXISTS (SELECT 1 FROM committee_issues WHERE id = ?7 AND filled = 0)`,
				)
				.bind(g.id, input.adminId, g.name, phone, email, now, input.issueId),
			// Logged only when the insert above wrote the guest, so a replay is not logged.
			auditAfter(db, {
				by: input.adminId,
				action: "committee.issued",
				subject: "registration",
				subjectId: g.id,
				detail: { member: memberName, issue: input.issueId },
				now,
			}),
			guestTicketInsert(db, g.id, g.code, now),
		]),
		db.prepare(`UPDATE committee_issues SET filled = 1 WHERE id = ?1 AND filled = 0`).bind(input.issueId),
		// No WhatsApp per Ticket: the member gets all their links in one message from /admin/committee.
		...guests.map((g) => queueTicketEmails(db, g.id, now)),
	]);

	if (written.meta.changes === 1) return { ok: true, issueId: input.issueId, tickets: guests.map((g) => ({ registrationId: g.id, name: g.name, code: g.code })) };

	const earlier = await issuedTickets(db, input.issueId);
	if (earlier !== null) return { ok: true, issueId: input.issueId, tickets: earlier };
	return { ok: false, reason: "sold-out", placesLeft: await placesLeft(db, now) };
}

/** The Tickets a Committee Issue made, in number order; null when there is no such issue. */
export async function issuedTickets(db: D1Database, issueId: string): Promise<IssuedTicket[] | null> {
	const { results } = await db
		.prepare(
			`SELECT r.id AS registrationId, t.name, t.code FROM registrations r
			   JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest'
			  WHERE r.committee_issue_id = ?1
			  ORDER BY r.rowid`,
		)
		.bind(issueId)
		.all<IssuedTicket>();
	if (results.length > 0) return results;
	const exists = await db.prepare(`SELECT 1 FROM committee_issues WHERE id = ?1`).bind(issueId).first();
	return exists ? [] : null;
}

/** A committee member and the Tickets issued for their guests, as `/admin/committee` lists them. */
export interface CommitteeMember {
	name: string;
	/** International digits, as `normalisePhone` writes them. */
	phone: string;
	email: string | null;
	/** Their guests' Tickets still valid, in number order; a cancelled one is left out. */
	tickets: IssuedTicket[];
}

/**
 * Every committee member issued guests, by name, once each: a member is the
 * same phone and name, case aside, as the numbering in `issueCommitteeGuests`.
 */
export async function committeeMembers(db: D1Database): Promise<CommitteeMember[]> {
	const { results } = await db
		.prepare(
			`SELECT c.member_phone AS phone, lower(c.member_name) AS memberKey, c.member_name AS memberName, c.member_email AS email,
			        r.id AS registrationId, t.name, t.code
			   FROM committee_issues c
			   JOIN registrations r ON r.committee_issue_id = c.id AND r.status = 'paid'
			   JOIN tickets t ON t.registration_id = r.id AND t.kind = 'guest'
			  ORDER BY lower(c.member_name), c.member_phone, c.created_at, r.rowid`,
		)
		.all<IssuedTicket & { phone: string; memberKey: string; memberName: string; email: string | null }>();
	const members = new Map<string, CommitteeMember>();
	for (const row of results) {
		const key = `${row.phone} ${row.memberKey}`;
		const member = members.get(key) ?? { name: row.memberName, phone: row.phone, email: row.email, tickets: [] };
		// The latest issue's email is the one to use.
		if (row.email !== null) member.email = row.email;
		member.tickets.push({ registrationId: row.registrationId, name: row.name, code: row.code });
		members.set(key, member);
	}
	return [...members.values()];
}
