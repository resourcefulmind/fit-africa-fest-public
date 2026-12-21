import { lagosSheetTime } from "../lagos-time";
import type { TicketKind } from "../sales/tickets";

/** One person on the guest list: a Ticket on a paid Registration. No Ticket codes: the list may be shared. */
export interface GuestListEntry {
	registrationId: string;
	kind: TicketKind;
	name: string;
	/** The Guest's own name; for a Plus-One, the Guest who named them. */
	guestName: string;
	/** International digits, e.g. 2348031234567. */
	phone: string | null;
	email: string | null;
	/**
	 * The person's own answer: the Guest's (and a Squad Lead's) on the Registration; a Plus-One's,
	 * and a Squad member's other than the Lead, on their Ticket, given on their Ticket page.
	 */
	mailingList: boolean;
	channel: "online" | "assisted";
	repName: string | null;
	paidAt: number;
	/** The Guest's Squad, or null outside one. A Squad has no Plus-Ones. */
	squad: { id: string; name: string } | null;
	/** For a Committee Guest (ADR 0008), the committee member who brings them; otherwise null. */
	committee: string | null;
}

interface Row extends Omit<GuestListEntry, "mailingList" | "squad"> {
	mailingList: number;
	squadId: string | null;
	squadName: string | null;
}

/**
 * A Ticket holder's own Mailing List answer, over `tickets t`, `registrations r` and `squads q`:
 * the Guest's (and a Squad Lead's) on the Registration, a Plus-One's and other Squad members' on their Ticket.
 */
export const TICKET_MAILING_LIST_SQL = `CASE WHEN t.kind = 'plus_one' OR q.lead_registration_id <> r.id THEN t.mailing_list ELSE r.mailing_list END`;

/** Everyone holding a Ticket, by Guest name, each Plus-One straight after their Guest. */
export async function listGuests(db: D1Database): Promise<GuestListEntry[]> {
	const { results } = await db
		.prepare(
			`SELECT r.id AS registrationId, t.kind, t.name, r.guest_name AS guestName, t.phone, t.email,
			        ${TICKET_MAILING_LIST_SQL} AS mailingList,
			        r.channel, s.name AS repName, r.paid_at AS paidAt, q.id AS squadId, q.name AS squadName,
			        c.member_name AS committee
			   FROM tickets t
			   JOIN registrations r ON r.id = t.registration_id AND r.status = 'paid'
			   LEFT JOIN staff s ON s.id = r.rep_id
			   LEFT JOIN squads q ON q.id = r.squad_id
			   LEFT JOIN committee_issues c ON c.id = r.committee_issue_id
			  ORDER BY lower(r.guest_name), r.id, t.kind`,
		)
		.all<Row>();
	return results.map(({ squadId, squadName, ...row }) => ({
		...row,
		mailingList: row.mailingList === 1,
		squad: squadId === null || squadName === null ? null : { id: squadId, name: squadName },
	}));
}

// A cell starting with one of these is a formula to Excel, Sheets or LibreOffice.
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell, always quoted with quotes doubled, and prefixed with `'` when
 * it would otherwise start a formula (CSV injection: a name such as
 * `=HYPERLINK(...)` typed into a sale form must stay text when an Admin opens
 * the export).
 */
export function csvCell(value: string): string {
	const safe = FORMULA_START.test(value) ? `'${value}` : value;
	return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * A phone number a spreadsheet keeps as text: a Nigerian number in its local
 * spaced form (0803 123 4567), anything else as `+` and digits (made safe by
 * `csvCell`), so no app turns it into a number and drops digits.
 */
export function sheetPhone(phone: string | null): string {
	if (phone === null) return "";
	const nigerian = /^234(\d{3})(\d{3})(\d{4})$/.exec(phone);
	return nigerian ? `0${nigerian[1]} ${nigerian[2]} ${nigerian[3]}` : `+${phone}`;
}

const HEADER = ["Name", "Guest or Plus-One", "Registered by", "Squad", "Phone", "Email", "Mailing List", "Sold (Online or Assisted)", "Rep", "Paid (Lagos time)"];

/** The guest list as CSV: UTF-8 with a byte-order mark (so Excel reads ₦ and accents), CRLF lines. */
export async function guestListCsv(db: D1Database): Promise<string> {
	const rows = (await listGuests(db)).map((g) => [
		g.name,
		g.committee !== null ? "Committee Guest" : g.kind === "guest" ? "Guest" : "Plus-One",
		g.committee ?? g.guestName,
		g.squad?.name ?? "",
		sheetPhone(g.phone),
		g.email ?? "",
		g.mailingList ? "Yes" : "No",
		g.committee !== null ? `Committee Guest of ${g.committee}` : g.channel === "assisted" ? "Assisted" : "Online",
		g.repName ?? "",
		lagosSheetTime(g.paidAt),
	]);
	return `﻿${[HEADER, ...rows].map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
