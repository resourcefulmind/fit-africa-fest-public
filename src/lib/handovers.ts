import { auditAfter } from "./audit";
import type { StaffMember } from "./auth/roles";

/**
 * SQL for what staff member `rep` owes, in kobo: the price of their paid
 * Assisted Sales minus their Handovers. `rep` is a placeholder such as "?2".
 * A cancelled sale still counts: the finance lead returns the Guest's money,
 * so the Rep still owes what they collected.
 */
export function balanceSql(rep: string): string {
	return `((SELECT COALESCE(SUM(r.amount_due), 0) FROM registrations r
	           WHERE r.rep_id = ${rep} AND r.channel = 'assisted' AND r.committee_issue_id IS NULL AND r.status IN ('paid', 'cancelled'))
	       - (SELECT COALESCE(SUM(h.amount_kobo), 0) FROM handovers h WHERE h.rep_id = ${rep}))`;
}

/** What `repId` owes now, in kobo. */
export async function repBalance(db: D1Database, repId: number): Promise<number> {
	const row = await db.prepare(`SELECT ${balanceSql("?1")} AS owed`).bind(repId).first<{ owed: number }>();
	return row!.owed;
}

/** One line of the Admin balance list. */
export interface RepBalance {
	repId: number;
	name: string;
	/** False for someone taken off the staff list who may still owe money. */
	active: boolean;
	sales: number;
	soldKobo: number;
	handedOverKobo: number;
	owedKobo: number;
}

/**
 * Every active Rep, and anyone else (an Admin who sold, a removed Rep) with
 * an Assisted Sale or a Handover, most owed first.
 */
export async function repBalances(db: D1Database): Promise<RepBalance[]> {
	return toRepBalances(await repBalancesStatement(db).all<RepBalanceRow>());
}

/** The rows behind `repBalances`, as one statement for a `db.batch`; turn them into balances with `toRepBalances`. */
export type RepBalanceRow = Omit<RepBalance, "active"> & { active: number };

export function toRepBalances({ results }: { results: RepBalanceRow[] }): RepBalance[] {
	return results.map((row) => ({ ...row, active: row.active === 1 }));
}

export function repBalancesStatement(db: D1Database): D1PreparedStatement {
	return db
		.prepare(
			`WITH sold AS (
			   -- A Squad's five members are one sale.
			   SELECT rep_id, COUNT(DISTINCT COALESCE(squad_id, id)) AS sales, SUM(amount_due) AS kobo FROM registrations
			    WHERE channel = 'assisted' AND committee_issue_id IS NULL AND status IN ('paid', 'cancelled') AND rep_id IS NOT NULL GROUP BY rep_id
			 ), handed AS (
			   SELECT rep_id, SUM(amount_kobo) AS kobo FROM handovers GROUP BY rep_id
			 )
			 SELECT s.id AS repId, s.name, s.active,
			        COALESCE(sold.sales, 0) AS sales,
			        COALESCE(sold.kobo, 0) AS soldKobo,
			        COALESCE(handed.kobo, 0) AS handedOverKobo,
			        COALESCE(sold.kobo, 0) - COALESCE(handed.kobo, 0) AS owedKobo
			   FROM staff s
			   LEFT JOIN sold ON sold.rep_id = s.id
			   LEFT JOIN handed ON handed.rep_id = s.id
			  WHERE (s.role = 'rep' AND s.active = 1) OR sold.rep_id IS NOT NULL OR handed.rep_id IS NOT NULL
			  ORDER BY owedKobo DESC, s.name, s.id`,
		);
}

export interface HandoverInput {
	/** Made when the form was shown; submitting the same form twice records one Handover. */
	handoverId: string;
	repId: number;
	amountKobo: number;
	note: string;
}

export type HandoverResult =
	| { ok: true; balanceKobo: number }
	| { ok: false; reason: "forbidden" }
	| { ok: false; reason: "more-than-owed"; owedKobo: number }
	| { ok: false; reason: "invalid"; fields: (keyof HandoverInput)[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Records a Rep passing money to the finance lead, including money a Guest
 * paid straight to the finance lead (say so in the note). One statement
 * checks that the recorder is an active Admin and that the amount is no more
 * than the Rep owes, so a caller that skipped the route guard still cannot
 * write a Handover and a balance never goes below zero.
 */
export async function recordHandover(
	db: D1Database,
	input: HandoverInput,
	admin: StaffMember,
	now: number,
): Promise<HandoverResult> {
	const note = input.note.trim();
	const fields: (keyof HandoverInput)[] = [];
	if (!UUID.test(input.handoverId)) fields.push("handoverId");
	if (!Number.isSafeInteger(input.amountKobo) || input.amountKobo <= 0) fields.push("amountKobo");
	if (note.length === 0 || note.length > 200) fields.push("note");
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };

	const [result] = await db.batch([
		db
			.prepare(
				`INSERT INTO handovers (id, rep_id, amount_kobo, note, recorded_by, created_at)
				 SELECT ?1, ?2, ?3, ?4, ?5, ?6
				  WHERE EXISTS (SELECT 1 FROM staff WHERE id = ?5 AND role = 'admin' AND active = 1)
				    AND NOT EXISTS (SELECT 1 FROM handovers WHERE id = ?1)
				    AND ?3 <= ${balanceSql("?2")}`,
			)
			.bind(input.handoverId, input.repId, input.amountKobo, note, admin.id, now),
		auditAfter(db, {
			by: admin.id,
			action: "handover.recorded",
			subject: "handover",
			subjectId: input.handoverId,
			detail: { repId: input.repId, amountKobo: input.amountKobo, note },
			now,
		}),
	]);
	if (result.meta.changes === 1) return { ok: true, balanceKobo: await repBalance(db, input.repId) };

	// Nothing was written: say why.
	const [earlier, recorder] = await db.batch<{ repId: number; amountKobo: number } | { ok: number }>([
		db.prepare(`SELECT rep_id AS repId, amount_kobo AS amountKobo FROM handovers WHERE id = ?1`).bind(input.handoverId),
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
	]);
	if (recorder.results.length === 0) return { ok: false, reason: "forbidden" };
	const replay = earlier.results[0] as { repId: number; amountKobo: number } | undefined;
	if (replay) {
		// The same form submitted again: report the first result, never record twice.
		if (replay.repId !== input.repId || replay.amountKobo !== input.amountKobo) {
			return { ok: false, reason: "invalid", fields: ["handoverId"] };
		}
		return { ok: true, balanceKobo: await repBalance(db, input.repId) };
	}
	return { ok: false, reason: "more-than-owed", owedKobo: await repBalance(db, input.repId) };
}

/** A Handover as Admins see it. */
export interface Handover {
	repId: number;
	repName: string;
	amountKobo: number;
	note: string;
	recordedByName: string;
	createdAt: number;
}

/** Handovers, newest first: one Rep's when `repId` is given, otherwise everyone's. */
export async function handoversFor(db: D1Database, repId?: number): Promise<Handover[]> {
	const { results } = await db
		.prepare(
			`SELECT h.rep_id AS repId, rep.name AS repName, h.amount_kobo AS amountKobo, h.note,
			        admin.name AS recordedByName, h.created_at AS createdAt
			   FROM handovers h
			   JOIN staff rep ON rep.id = h.rep_id
			   JOIN staff admin ON admin.id = h.recorded_by
			  WHERE ?1 IS NULL OR h.rep_id = ?1
			  ORDER BY h.created_at DESC, h.rowid DESC`,
		)
		.bind(repId ?? null)
		.all<Handover>();
	return results;
}
