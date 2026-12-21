import { csvCell, sheetPhone } from "../admin/guest-list";
import { paidOnCodeSql, pricedOnCodeSql, promoterSlotsTakenSql } from "./promoters";

/**
 * What each Promoter has brought (docs/specs/promoter-codes.md, Design >
 * Admin): the Admin Promoters page, its CSV, and the Promoter's private page.
 * Only paid Registrations count; cancelled and `needs_refund` ones count
 * nowhere. Commission is worked out by hand from these totals.
 */

/**
 * Each total for Promoter `p` (a table alias) as SQL, from the Registrations
 * and Sweat Passes that carry it. Ticket money is what each Ticket cost when
 * its Registration was made (`ticket_kobo`): never the room, which is not the
 * Promoter's.
 */
export const PROMOTER_TOTALS_SQL = {
	registrations: (p: string) => paidOnCodeSql(`${p}.id`),
	people: (p: string) => `(SELECT COALESCE(SUM(1 + r.has_plus_one), 0) FROM registrations r WHERE r.promoter_id = ${p}.id AND r.status = 'paid')`,
	ticketKobo: (p: string) => `(SELECT COALESCE(SUM(r.ticket_kobo), 0) FROM registrations r WHERE r.promoter_id = ${p}.id AND r.status = 'paid')`,
	discountKobo: (p: string) => `(SELECT COALESCE(SUM(r.discount_kobo), 0) FROM registrations r WHERE r.promoter_id = ${p}.id AND r.status = 'paid')`,
	sweatPasses: (p: string) => `(SELECT COUNT(*) FROM sweat_passes sp WHERE sp.promoter_id = ${p}.id)`,
};

/** A Promoter's totals, as the Promoter itself may see them: no contact details. */
export interface PromoterTotals {
	name: string;
	code: string;
	percent: number;
	maxRegistrations: number;
	endsAt: number;
	active: boolean;
	registrations: number;
	people: number;
	ticketKobo: number;
	discountKobo: number;
	sweatPasses: number;
	/** The limit less paid Registrations and live Holds, never below 0. */
	slotsLeft: number;
}

/** A Promoter as the Admin Promoters page lists it. */
export interface PromoterRow extends PromoterTotals {
	id: number;
	/** Someone has paid or started paying at this percentage, so it can no longer change. */
	percentFixed: boolean;
	contactName: string | null;
	contactPhone: string | null;
	notes: string | null;
	viewToken: string;
}

type Row = Omit<PromoterRow, "active" | "percentFixed"> & { active: number; percentFixed: number };

/** Each Promoter with its totals. `?1` is `now`. */
const SELECT = `
	SELECT p.id, p.name, p.code, p.percent, p.max_registrations AS maxRegistrations, p.ends_at AS endsAt, p.active,
	       p.contact_name AS contactName, p.contact_phone AS contactPhone, p.notes, p.view_token AS viewToken,
	       ${PROMOTER_TOTALS_SQL.registrations("p")} AS registrations,
	       ${PROMOTER_TOTALS_SQL.people("p")} AS people,
	       ${PROMOTER_TOTALS_SQL.ticketKobo("p")} AS ticketKobo,
	       ${PROMOTER_TOTALS_SQL.discountKobo("p")} AS discountKobo,
	       ${PROMOTER_TOTALS_SQL.sweatPasses("p")} AS sweatPasses,
	       MAX(0, p.max_registrations - ${promoterSlotsTakenSql("p.id", "?1")}) AS slotsLeft,
	       ${pricedOnCodeSql("p.id")} > 0 AS percentFixed
	  FROM promoters p`;

const toRow = (row: Row): PromoterRow => ({ ...row, active: row.active === 1, percentFixed: row.percentFixed === 1 });

/** Every Promoter with its totals, best sellers first. */
export async function listPromoters(db: D1Database, now: number): Promise<PromoterRow[]> {
	const { results } = await db.prepare(`${SELECT} ORDER BY registrations DESC, sweatPasses DESC, p.name COLLATE NOCASE`).bind(now).all<Row>();
	return results.map(toRow);
}

/** The Promoter's private page (`/promoter/<token>`): totals only, or null for a token that is not one. */
export async function promoterByToken(db: D1Database, token: string, now: number): Promise<PromoterTotals | null> {
	if (!/^[0-9a-f]{32,}$/.test(token)) return null;
	const row = await db.prepare(`${SELECT} WHERE p.view_token = ?2`).bind(now, token).first<Row>();
	if (row === null) return null;
	const { id: _id, contactName: _name, contactPhone: _phone, notes: _notes, viewToken: _token, percentFixed: _fixed, ...totals } = toRow(row);
	return totals;
}

const CSV_HEADER = [
	"Promoter",
	"Code",
	"Percent off",
	"Limit",
	"Paid Registrations",
	"People",
	"Ticket money (₦)",
	"Discount given (₦)",
	"Free Workout Passes",
	"Slots left",
	"Ends (Lagos time)",
	"Status",
	"Contact",
	"Contact phone",
	"Notes",
];

const ENDS = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Africa/Lagos",
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/** Whether a Promoter Code works at `now`, in a word for Admins. */
export function promoterStatus(p: Pick<PromoterTotals, "active" | "endsAt" | "slotsLeft">, now: number): string {
	if (!p.active) return "Switched off";
	if (now >= p.endsAt) return "Ended";
	if (p.slotsLeft === 0) return "Used up";
	return "Working";
}

/** Every Promoter as CSV, the way the guest list is: UTF-8 with a byte-order mark, CRLF lines, formula-safe cells, whole naira. */
export async function promotersCsv(db: D1Database, now: number): Promise<string> {
	const rows = (await listPromoters(db, now)).map((p) => [
		p.name,
		p.code,
		String(p.percent),
		String(p.maxRegistrations),
		String(p.registrations),
		String(p.people),
		String(p.ticketKobo / 100),
		String(p.discountKobo / 100),
		String(p.sweatPasses),
		String(p.slotsLeft),
		ENDS.format(p.endsAt),
		promoterStatus(p, now),
		p.contactName ?? "",
		sheetPhone(p.contactPhone),
		p.notes ?? "",
	]);
	return `﻿${[CSV_HEADER, ...rows].map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
