import { auditAfter } from "../audit";
import { normalisePhone } from "../phone";
import { asCode, PROMOTER_LIMITS, promoterCodeFrom } from "./code";

export { PROMOTER_LIMITS, promoterCodeFrom };

/**
 * Promoters and their Promoter Codes (docs/specs/promoter-codes.md, ADR
 * 0006): a Promoter sells Fit Africa Fest to its own people, whose
 * Registrations take `percent` off the Ticket price, up to
 * `max_registrations` of them, until `ends_at`.
 */

/** How many numbered codes to try when the one asked for is taken. */
const MAX_NUMBERED = 99;

/** What an Admin types to create a Promoter. */
export interface PromoterInput {
	name: string;
	/** Blank to make the code from the name. */
	code: string;
	percent: number;
	maxRegistrations: number;
	endsAt: number;
	contactName: string;
	contactPhone: string;
	notes: string;
}

export type PromoterField = "name" | "code" | "percent" | "maxRegistrations" | "endsAt" | "contactName" | "contactPhone" | "notes";

export type CreatePromoterResult =
	| { ok: true; id: number; code: string }
	| { ok: false; reason: "invalid"; fields: PromoterField[] }
	/** Every numbered code up to `MAX_NUMBERED` was taken: shorten it differently. */
	| { ok: false; reason: "code-taken" };

/** The code with `n` on the end, shortened so it stays within 12. */
function numbered(code: string, n: number): string {
	if (n === 1) return code;
	const suffix = String(n);
	return code.slice(0, PROMOTER_LIMITS.code - suffix.length) + suffix;
}

/** A token for the Promoter's private link: 40 hex characters. */
export function newViewToken(): string {
	return [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const isWholeIn = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

/** What an Admin can change on a Promoter after it is made: everything but the code, which is already shared. */
export interface PromoterUpdate extends Omit<PromoterInput, "code"> {
	active: boolean;
}

interface ReadPromoter {
	name: string;
	percent: number;
	maxRegistrations: number;
	endsAt: number;
	contactName: string | null;
	contactPhone: string | null;
	notes: string | null;
}

/** Cleans and checks what an Admin typed, in form order; the code only when one is being made. */
function readPromoter<T extends Omit<PromoterInput, "code"> & { code?: string }>(
	input: T,
): ({ ok: true; code: string } & ReadPromoter) | { ok: false; fields: PromoterField[] } {
	const name = input.name.trim();
	const code = input.code === undefined ? "" : promoterCodeFrom(input.code.trim() || name);
	const contactName = input.contactName.trim() || null;
	const phoneTyped = input.contactPhone.trim();
	const contactPhone = phoneTyped ? normalisePhone(phoneTyped) : null;
	const notes = input.notes.trim() || null;

	const fields: PromoterField[] = [];
	if (name.length === 0 || name.length > PROMOTER_LIMITS.name) fields.push("name");
	if (input.code !== undefined && code.length < 2) fields.push("code");
	if (!isWholeIn(input.percent, 1, PROMOTER_LIMITS.maxPercent)) fields.push("percent");
	if (!isWholeIn(input.maxRegistrations, 1, 10_000)) fields.push("maxRegistrations");
	if (!Number.isFinite(input.endsAt)) fields.push("endsAt");
	if (contactName !== null && contactName.length > PROMOTER_LIMITS.contactName) fields.push("contactName");
	if (phoneTyped && contactPhone === null) fields.push("contactPhone");
	if (notes !== null && notes.length > PROMOTER_LIMITS.notes) fields.push("notes");
	if (fields.length > 0) return { ok: false, fields };
	return { ok: true, name, code, percent: input.percent, maxRegistrations: input.maxRegistrations, endsAt: input.endsAt, contactName, contactPhone, notes };
}

/**
 * Creates a Promoter and its code. The code is the one typed, or one made from
 * the name; when it is taken the lowest free number goes on the end
 * (`EKORUN2`), each try one INSERT that the UNIQUE index decides, so two
 * Admins saving at once cannot get the same code.
 */
export async function createPromoter(db: D1Database, input: PromoterInput, by: number, now: number): Promise<CreatePromoterResult> {
	const read = readPromoter(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };

	for (let n = 1; n <= MAX_NUMBERED; n++) {
		const code = numbered(read.code, n);
		const [inserted] = await db.batch([
			db
				.prepare(
					`INSERT INTO promoters (name, code, percent, max_registrations, ends_at, active, contact_name, contact_phone, notes, view_token, created_at)
					 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8, ?9, ?10)
					 ON CONFLICT (code) DO NOTHING`,
				)
				.bind(read.name, code, read.percent, read.maxRegistrations, read.endsAt, read.contactName, read.contactPhone, read.notes, newViewToken(), now),
			auditAfter(db, {
				by,
				action: "promoter.created",
				subject: "promoter",
				subjectId: { sql: "(SELECT id FROM promoters WHERE code = ?)", params: [code] },
				detail: { code, percent: read.percent, maxRegistrations: read.maxRegistrations, endsAt: read.endsAt },
				now,
			}),
		]);
		if (inserted.meta.changes === 1) return { ok: true, id: Number(inserted.meta.last_row_id), code };
	}
	return { ok: false, reason: "code-taken" };
}

/** Paid Registrations on Promoter `promoterId` (SQL): the report's count, and what the limit can never go below. */
export function paidOnCodeSql(promoterId: string): string {
	return `(SELECT COUNT(*) FROM registrations pr WHERE pr.promoter_id = ${promoterId} AND pr.status = 'paid')`;
}

/**
 * Registrations on Promoter `promoterId` (SQL) bought or still payable at the
 * percentage they were made with: paid, held, or expired with a Paystack
 * checkout that can still be paid late. Cancelled and `needs_refund` ones,
 * whose money goes back, do not count.
 */
export function pricedOnCodeSql(promoterId: string): string {
	return `(SELECT COUNT(*) FROM registrations pr
	          WHERE pr.promoter_id = ${promoterId}
	            AND (pr.status IN ('paid', 'held')
	                 OR (pr.status = 'expired' AND EXISTS (SELECT 1 FROM payment_attempts pa WHERE pa.registration_id = pr.id))))`;
}

export type UpdatePromoterResult =
	| { ok: true }
	| { ok: false; reason: "invalid"; fields: PromoterField[] }
	| { ok: false; reason: "not-found" }
	/** Someone has paid, or started paying, at the old percentage, so two Guests on it would pay differently. */
	| { ok: false; reason: "percent-fixed" }
	| { ok: false; reason: "limit-below-sold"; sold: number };

/**
 * Changes a Promoter. One UPDATE checks, at that moment, that the percentage
 * is unchanged or nobody has paid or started paying on the code (a Hold, even
 * an expired one, can still be paid at its old price), and that the limit is
 * not below its paid Registrations, so a sale landing mid-edit cannot slip
 * past either rule (ADR 0006).
 */
export async function updatePromoter(db: D1Database, id: number, input: PromoterUpdate, by: number, now: number): Promise<UpdatePromoterResult> {
	const read = readPromoter(input);
	if (!read.ok) return { ok: false, reason: "invalid", fields: read.fields };
	const active = input.active ? 1 : 0;

	const [updated] = await db.batch([
		db
			.prepare(
				`UPDATE promoters
				    SET name = ?2, percent = ?3, max_registrations = ?4, ends_at = ?5, active = ?6,
				        contact_name = ?7, contact_phone = ?8, notes = ?9
				  WHERE id = ?1
				    AND (percent = ?3 OR ${pricedOnCodeSql("promoters.id")} = 0)
				    AND ?4 >= ${paidOnCodeSql("promoters.id")}`,
			)
			.bind(id, read.name, read.percent, read.maxRegistrations, read.endsAt, active, read.contactName, read.contactPhone, read.notes),
		auditAfter(db, {
			by,
			action: "promoter.changed",
			subject: "promoter",
			subjectId: id,
			detail: { percent: read.percent, maxRegistrations: read.maxRegistrations, endsAt: read.endsAt, active: input.active },
			now,
		}),
	]);
	if (updated.meta.changes === 1) return { ok: true };

	// Display only, after the refusal: says why.
	const row = await db
		.prepare(`SELECT percent, ${paidOnCodeSql("promoters.id")} AS sold, ${pricedOnCodeSql("promoters.id")} AS priced FROM promoters WHERE id = ?1`)
		.bind(id)
		.first<{ percent: number; sold: number; priced: number }>();
	if (row === null) return { ok: false, reason: "not-found" };
	if (row.percent !== read.percent && row.priced > 0) return { ok: false, reason: "percent-fixed" };
	return { ok: false, reason: "limit-below-sold", sold: row.sold };
}

/** Gives a Promoter a new private link; the old one stops working at once. */
export async function renewPromoterLink(db: D1Database, id: number, by: number, now: number): Promise<{ ok: true } | { ok: false; reason: "not-found" }> {
	const [updated] = await db.batch([
		db.prepare("UPDATE promoters SET view_token = ?2 WHERE id = ?1").bind(id, newViewToken()),
		auditAfter(db, { by, action: "promoter.link_renewed", subject: "promoter", subjectId: id, now }),
	]);
	return updated.meta.changes === 1 ? { ok: true } : { ok: false, reason: "not-found" };
}

/**
 * Registrations a Promoter Code has taken at instant `now` (SQL expressions):
 * one per paid Registration and one per Hold not yet expired, with or without
 * a Plus-One, leaving out Registration `except` when given. Cancelled,
 * expired and `needs_refund` take none.
 */
export function promoterSlotsTakenSql(promoterId: string, now: string, except?: string): string {
	return `(SELECT COUNT(*) FROM registrations pr
	          WHERE pr.promoter_id = ${promoterId}${except ? ` AND pr.id <> ${except}` : ""}
	            AND (pr.status = 'paid' OR (pr.status = 'held' AND pr.hold_expires_at > ${now})))`;
}

/**
 * True, as SQL, when Registration `r` (a table alias) may be paid at `now`
 * as far as its Promoter Code goes: it has none, its Hold is still inside its
 * 30 minutes (and so holds a slot), or, paid late, everything else the code
 * has taken (paid and live Holds) is within its limit, so the code ends at
 * most one over. Leaving checkouts unpaid until their Holds expire therefore
 * cannot stretch a limit without end.
 */
export function codeAllowsPaymentSql(r: string, now: string): string {
	return `(${r}.promoter_id IS NULL OR ${r}.hold_expires_at > ${now}
	         OR ${promoterSlotsTakenSql(`${r}.promoter_id`, now, `${r}.id`)}
	            <= (SELECT max_registrations FROM promoters WHERE id = ${r}.promoter_id))`;
}

/**
 * The SQL a Registration's INSERT needs for a Promoter Code bound at `code`
 * (a parameter, NULL for none), with settings aliased `s`: the join, the
 * condition that a typed code is real and has a slot free at `now`, and the
 * values for `promoter_id, discount_kobo, ticket_kobo`. `discount` is also
 * what comes off `amount_due`.
 */
export function promoterCodeSql(code: string, now: string): { join: string; usable: string; discount: string; columns: string } {
	const discount = discountKoboSql("s.price_kobo", "p");
	return {
		join: `LEFT JOIN promoters p ON p.code = ${code}`,
		usable: `(${code} IS NULL OR (p.id IS NOT NULL AND ${promoterCodeUsableSql("p", now)}))`,
		discount,
		columns: `p.id, ${discount}, s.price_kobo - ${discount}`,
	};
}

/**
 * True, as SQL, when Promoter `p` (a table alias) can discount one more
 * Registration at `now`: switched on, not ended, a slot free. Put it in the
 * WHERE of the statement that writes the Registration, never a read before
 * it, so two Guests racing for the last slot cannot both get it.
 */
export function promoterCodeUsableSql(p: string, now: string): string {
	return `(${p}.active = 1 AND ${now} < ${p}.ends_at AND ${promoterSlotsTakenSql(`${p}.id`, now)} < ${p}.max_registrations)`;
}

/** What Promoter `p` takes off Ticket price `price` (SQL), rounded down to whole naira; 0 with no Promoter. */
export function discountKoboSql(price: string, p: string): string {
	return `(CASE WHEN ${p}.id IS NULL THEN 0 ELSE (${price} * ${p}.percent / 10000) * 100 END)`;
}

/** The same discount in JS, for display only. */
export function discountKobo(priceKobo: number, percent: number): number {
	return Math.floor((priceKobo * percent) / 10000) * 100;
}

/** Why a typed code cannot be used, for the form: never decides whether to write. */
export type CodeRefusal = { ok: false; reason: "code-unknown" } | { ok: false; reason: "code-ended" } | { ok: false; reason: "code-used-up" };

const CODE_REASONS: ReadonlySet<string> = new Set(["code-unknown", "code-ended", "code-used-up"]);

/** Whether a refused Hold or sale was refused for its Promoter Code. */
export function isCodeRefusal(result: { ok: false; reason: string }): result is CodeRefusal {
	return CODE_REASONS.has(result.reason);
}

/**
 * A code a Guest or Rep typed, ready to match: capitals and digits, or null
 * when nothing was typed. Never cut short, so a longer typo matches no code
 * rather than another Promoter's.
 */
export function typedCode(code: string | null | undefined): string | null {
	const cleaned = asCode((code ?? "").slice(0, PROMOTER_LIMITS.typed));
	return cleaned.length > 0 ? cleaned : null;
}

/** A Promoter Code as the Register and Rep forms show it once applied. */
export interface AppliedCode {
	ok: true;
	promoterId: number;
	code: string;
	name: string;
	percent: number;
}

/**
 * Whether `code` can be used at `now`, and if not why. Display only: the
 * statement that writes the Registration checks again.
 */
export async function checkCode(db: D1Database, code: string, now: number): Promise<AppliedCode | CodeRefusal> {
	const typed = typedCode(code);
	if (typed === null) return { ok: false, reason: "code-unknown" };
	const row = await db
		.prepare(
			`SELECT p.id, p.code, p.name, p.percent, p.active, p.ends_at AS endsAt,
			        ${promoterSlotsTakenSql("p.id", "?2")} AS taken, p.max_registrations AS max
			   FROM promoters p WHERE p.code = ?1`,
		)
		.bind(typed, now)
		.first<{ id: number; code: string; name: string; percent: number; active: number; endsAt: number; taken: number; max: number }>();
	if (row === null) return { ok: false, reason: "code-unknown" };
	if (row.active !== 1 || now >= row.endsAt) return { ok: false, reason: "code-ended" };
	if (row.taken >= row.max) return { ok: false, reason: "code-used-up" };
	return { ok: true, promoterId: row.id, code: row.code, name: row.name, percent: row.percent };
}

/**
 * Who sent the person following a link with `?code=`: the Promoter's name for
 * "Invited by …" and the free sign-up, which credits any known code, and
 * whether the code still gives its discount, so the ticket links carry it
 * only then. Null for no code or one that is not a Promoter's.
 */
export async function promoterInvite(
	db: D1Database,
	code: string | null | undefined,
	now: number,
): Promise<{ name: string; code: string; usable: boolean } | null> {
	const typed = typedCode(code);
	if (typed === null) return null;
	const row = await db
		.prepare(`SELECT p.name, p.code, ${promoterCodeUsableSql("p", "?2")} AS usable FROM promoters p WHERE p.code = ?1`)
		.bind(typed, now)
		.first<{ name: string; code: string; usable: number }>();
	return row && { name: row.name, code: row.code, usable: row.usable === 1 };
}
