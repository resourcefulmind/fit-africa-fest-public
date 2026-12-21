/**
 * People (docs/specs/people.md): every Holder in one list, read only over the
 * tables that already hold them. A Ticket of a paid Registration and a Sweat
 * Pass stay in their own tables (ADR 0005); this module only joins them, as
 * the Door list does, so no Place, money or refund figure can change.
 */
import type { TicketKind } from "../sales/tickets";
import { csvCell, sheetPhone, TICKET_MAILING_LIST_SQL } from "./guest-list";
import { lagosSheetTime } from "../lagos-time";
import { normalisePhone } from "../phone";
import { UPGRADED_TICKET_SQL } from "../sweat/passes";

export type HolderKind = TicketKind | "sweat";

/** One Holder: a Ticket of a paid Registration, or a Sweat Pass that has not been upgraded. */
export interface Holder {
	kind: HolderKind;
	name: string;
	/** The Registration, for a Ticket; null for a Sweat Pass. */
	registrationId: string | null;
	/** The Guest's own name; for a Plus-One, the Guest who named them; null for a Sweat Pass. */
	guestName: string | null;
	/** A Guest's Squad, or null outside one. */
	squad: { id: string; name: string } | null;
	/** For a Committee Guest (ADR 0008), the committee member who brings them; otherwise null. */
	committee: string | null;
	/** A child's Sweat Pass, signed up by a parent or guardian. */
	minor: boolean;
	/** A Ticket that replaced its holder's Sweat Pass (an Upgrade). */
	wasSweatPass: boolean;
	/** International digits; a minor's Sweat Pass carries the parent's or guardian's. */
	phone: string | null;
	email: string | null;
	/** The Holder's own Mailing List answer, as the guest list reads a Ticket's. */
	mailingList: boolean;
	/** When they Arrived at The Sweat, by the phone's clock; an upgraded pass's earlier Check-in counts on its Ticket. */
	arrivedSweatAt: number | null;
	/** When they Arrived at The Rave; always null for a Sweat Pass, which does not admit to it. */
	arrivedRaveAt: number | null;
}

interface TicketRow {
	kind: TicketKind;
	name: string;
	registrationId: string;
	guestName: string;
	squadId: string | null;
	squadName: string | null;
	committee: string | null;
	wasSweatPass: number;
	phone: string | null;
	email: string | null;
	mailingList: number;
	arrivedSweatAt: number | null;
	arrivedRaveAt: number | null;
}

// A Check-in is kept once per code and half of the day (the earliest); a Conflict is never a second arrival.
const checkInAt = (part: "sweat" | "rave", code: string) => `(SELECT c.scanned_at FROM checkins c WHERE c.part = '${part}' AND c.code = ${code})`;

// Each upgraded Sweat Pass's Ticket, by the Door's rule, and the pass's morning Check-in. Read once
// per query and joined to the Tickets (\`sweat_passes\` has no index on \`upgraded_registration_id\`, so a
// lookup per Ticket would read the whole table once for every Ticket).
const UPGRADED_WITH = `WITH upgraded AS MATERIALIZED (
	SELECT ticketCode, MIN(sweatAt) AS sweatAt
	  FROM (SELECT ${UPGRADED_TICKET_SQL} AS ticketCode, ${checkInAt("sweat", "sp.code")} AS sweatAt
	          FROM sweat_passes sp WHERE sp.upgraded_registration_id IS NOT NULL)
	 WHERE ticketCode IS NOT NULL
	 GROUP BY ticketCode)`;

// Every Ticket of a paid Registration, with the Sweat Pass it replaced, if any, as \`u\`.
const PAID_TICKETS = `tickets t JOIN registrations r ON r.id = t.registration_id AND r.status = 'paid' LEFT JOIN upgraded u ON u.ticketCode = t.code`;

// A Ticket's arrival at The Sweat: the earlier of its own Check-in and the Sweat Pass's it replaced.
const TICKET_SWEAT_AT = `MIN(COALESCE(${checkInAt("sweat", "t.code")}, u.sweatAt), COALESCE(u.sweatAt, ${checkInAt("sweat", "t.code")}))`;

const TICKETS_SQL = `
	${UPGRADED_WITH}
	SELECT t.kind, t.name, r.id AS registrationId, r.guest_name AS guestName, q.id AS squadId, q.name AS squadName,
	       c.member_name AS committee,
	       u.ticketCode IS NOT NULL AS wasSweatPass,
	       t.phone, t.email,
	       ${TICKET_MAILING_LIST_SQL} AS mailingList,
	       ${TICKET_SWEAT_AT} AS arrivedSweatAt, ${checkInAt("rave", "t.code")} AS arrivedRaveAt
	  FROM ${PAID_TICKETS}
	  LEFT JOIN squads q ON q.id = r.squad_id
	  LEFT JOIN committee_issues c ON c.id = r.committee_issue_id
	 ORDER BY lower(r.guest_name), r.id, t.kind`;

interface PassRow {
	name: string;
	minor: number;
	phone: string;
	email: string;
	mailingList: number;
	arrivedSweatAt: number | null;
}

// A Sweat Pass is a Holder only while no paid Ticket replaced it, by the same rule the Door uses.
const PASSES_SQL = `
	SELECT sp.name, sp.for_minor AS minor, sp.phone, sp.email, sp.mailing_list AS mailingList, ${checkInAt("sweat", "sp.code")} AS arrivedSweatAt
	  FROM sweat_passes sp
	 WHERE ${UPGRADED_TICKET_SQL} IS NULL`;

const sortKey = (h: Holder) => (h.guestName ?? h.name).toLowerCase();

/** Every Holder by name (a Plus-One's is their Guest's), each Plus-One straight after their Guest. */
export async function listPeople(db: D1Database): Promise<Holder[]> {
	const [tickets, passes] = await db.batch([db.prepare(TICKETS_SQL), db.prepare(PASSES_SQL)]);
	const holders: Holder[] = [
		...(tickets.results as TicketRow[]).map(({ squadId, squadName, wasSweatPass, mailingList, ...row }) => ({
			...row,
			mailingList: mailingList === 1,
			squad: squadId === null || squadName === null ? null : { id: squadId, name: squadName },
			minor: false,
			wasSweatPass: wasSweatPass === 1,
		})),
		...(passes.results as PassRow[]).map((row) => ({
			kind: "sweat" as const,
			name: row.name,
			registrationId: null,
			guestName: null,
			squad: null,
			committee: null,
			minor: row.minor === 1,
			wasSweatPass: false,
			phone: row.phone,
			email: row.email,
			mailingList: row.mailingList === 1,
			arrivedSweatAt: row.arrivedSweatAt,
			arrivedRaveAt: null,
		})),
	];
	// Stable, so Tickets keep the order the query gave them: a Plus-One after their Guest.
	return holders.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
}

/**
 * Whether a Holder answers the People search: part of their name or, for a
 * Plus-One, their Guest's; a whole phone in any form `normalisePhone` reads
 * (`0803 123 4567`, `+234 803 123 4567`); or 4 or more of its digits, a local
 * `0` standing for `234`.
 */
export function holderMatches(h: Pick<Holder, "name" | "guestName" | "phone">, query: string): boolean {
	const q = query.trim();
	if (!q) return true;
	const needle = q.toLowerCase();
	if (h.name.toLowerCase().includes(needle) || (h.guestName ?? "").toLowerCase().includes(needle)) return true;
	const phone = h.phone ?? "";
	if (normalisePhone(q) === phone) return true;
	const digits = q.replace(/\D/g, "");
	if (digits.length < 4) return false;
	// The start of a local number (0803 123) is stored as 234 then the rest, without its 0.
	return phone.includes(digits) || (digits.startsWith("0") && phone.startsWith(`234${digits.slice(1)}`));
}

/** How many Holders the People page lists before "Show more". */
export const PEOPLE_PAGE = 100;

/**
 * The first pages of a list, for the `show` count a "Show more" link asks for:
 * a whole number of pages, never fewer than one. The 800-Holder staging check
 * measured the whole list at about three times the free plan's 10 ms of CPU
 * per request, and 100 rows at a time keeps the page with the others.
 */
export function firstPages<T>(rows: T[], show: string | null): { rows: T[]; shown: number; next: number | null } {
	const asked = Number.parseInt(show ?? "", 10);
	const pages = asked > 0 ? Math.ceil(asked / PEOPLE_PAGE) : 1;
	const shown = Math.min(rows.length, pages * PEOPLE_PAGE);
	return { rows: rows.slice(0, shown), shown, next: shown < rows.length ? (pages + 1) * PEOPLE_PAGE : null };
}

/** How many Holders hold a Ticket and how many a Sweat Pass, and how many of each have Arrived at each half they may enter. */
export interface ExpectedCounts {
	tickets: number;
	passes: number;
	ticketsArrivedSweat: number;
	ticketsArrivedRave: number;
	passesArrivedSweat: number;
}

// A Sweat Pass whose holder is still a Holder of it: no paid Ticket replaced it, by the Door's rule.
const PASS_NOT_UPGRADED = `${UPGRADED_TICKET_SQL} IS NULL`;

/**
 * The Expected and Arrived counts in one row, by the same rules as
 * `listPeople`, for the dashboard's batch: every Holder is Expected at The
 * Sweat, Ticket holders at The Rave.
 */
export const EXPECTED_SQL = `
	${UPGRADED_WITH}
	SELECT (SELECT COUNT(*) FROM ${PAID_TICKETS}) AS tickets,
	       (SELECT COUNT(*) FROM sweat_passes sp WHERE ${PASS_NOT_UPGRADED}) AS passes,
	       (SELECT COUNT(*) FROM ${PAID_TICKETS} WHERE ${TICKET_SWEAT_AT} IS NOT NULL) AS ticketsArrivedSweat,
	       (SELECT COUNT(*) FROM ${PAID_TICKETS} WHERE ${checkInAt("rave", "t.code")} IS NOT NULL) AS ticketsArrivedRave,
	       (SELECT COUNT(*) FROM sweat_passes sp WHERE ${PASS_NOT_UPGRADED} AND ${checkInAt("sweat", "sp.code")} IS NOT NULL) AS passesArrivedSweat`;

/** The Type a person reads: the glossary's names, with the Sweat Pass under its public name. */
const HOLDER_TYPE: Record<HolderKind, string> = { guest: "Guest", plus_one: "Plus-One", sweat: "Free Workout Pass" };

const HEADER = [
	"Name",
	"Type",
	"Under 18",
	"Squad",
	"Registered by",
	"Phone",
	"Email",
	"Mailing List",
	"Was a Free Workout Pass",
	"Morning Workout check-in (Lagos time)",
	"The Rave check-in (Lagos time)",
];

const yesNo = (value: boolean) => (value ? "Yes" : "No");

const checkedIn = (at: number | null) => (at === null ? "" : lagosSheetTime(at));

/** Every Holder as CSV: UTF-8 with a byte-order mark, CRLF lines, each cell made safe by `csvCell`, as `guests.csv` is. */
export async function peopleCsv(db: D1Database): Promise<string> {
	const rows = (await listPeople(db)).map((h) => [
		h.name,
		h.committee === null ? HOLDER_TYPE[h.kind] : "Committee Guest",
		yesNo(h.minor),
		h.squad?.name ?? "",
		h.committee ?? h.guestName ?? "",
		sheetPhone(h.phone),
		h.email ?? "",
		yesNo(h.mailingList),
		yesNo(h.wasSweatPass),
		checkedIn(h.arrivedSweatAt),
		checkedIn(h.arrivedRaveAt),
	]);
	return `\uFEFF${[HEADER, ...rows].map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
