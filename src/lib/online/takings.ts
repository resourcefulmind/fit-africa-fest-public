import { withPaystackFeeSql } from "./fee";

/**
 * Online Takings: all money Paystack verified, Paystack's fee included,
 * Tickets and Accommodation together, counted against the Paystack Starter limit (ADR 0003). Read from
 * `payments`, so any later kind of online payment that lands there counts
 * too. Assisted Sales are never in it.
 */

/** A Starter account stops taking payments at ₦8,000,000 (ADR 0003). */
export const TAKINGS_LIMIT_KOBO = 800_000_000;
/** Admins are warned from ₦6,500,000 (spec: Decisions > Paystack limit). */
export const TAKINGS_WARNING_KOBO = 650_000_000;

/** Kobo Paystack has verified, as an SQL expression. */
export const ONLINE_TAKINGS_SQL = `(SELECT COALESCE(SUM(p.amount_kobo), 0) FROM payments p)`;

/**
 * True, as SQL, while Online Takings plus the money on its way (live online
 * Holds) plus `amount`, each with the Paystack fee the Guest pays on top,
 * stay within ₦8,000,000. A live Squad Hold is one payment, the Squad price
 * with one fee, as its Squad Lead pays it. Put it in the WHERE of the
 * statement that writes the Hold, never in a read before it, so Guests
 * racing for the last naira under the limit cannot all get through.
 * `amount` and `now` are SQL expressions or parameters, e.g. `s.price_kobo`, `?11`.
 */
export function withinTakingsLimitSql(amount: string, now: string): string {
	return `${ONLINE_TAKINGS_SQL}
	        + (SELECT COALESCE(SUM(${withPaystackFeeSql("g.due")}), 0)
	             FROM (SELECT SUM(h.amount_due) AS due FROM registrations h
	                    WHERE h.channel = 'online' AND h.status = 'held' AND h.hold_expires_at > ${now}
	                    GROUP BY COALESCE(h.squad_id, h.id)) g)
	        + ${withPaystackFeeSql(amount)} <= ${TAKINGS_LIMIT_KOBO}`;
}

/** Whether online checkout of `amountKobo` more would pass the limit at `now`. Display only. */
export async function pastTakingsLimit(db: D1Database, amountKobo: number, now: number): Promise<boolean> {
	const within = await db.prepare(`SELECT ${withinTakingsLimitSql("?1", "?2")} AS ok`).bind(amountKobo, now).first<number>("ok");
	return within !== 1;
}

export interface OnlineTakings {
	takingsKobo: number;
	limitKobo: number;
	warnFromKobo: number;
	/** From ₦6,500,000 on. */
	warning: boolean;
}

/** Online Takings of `takingsKobo` against the limit and the warning, from wherever it was read. */
export function takingsFrom(takingsKobo: number): OnlineTakings {
	return {
		takingsKobo,
		limitKobo: TAKINGS_LIMIT_KOBO,
		warnFromKobo: TAKINGS_WARNING_KOBO,
		warning: takingsKobo >= TAKINGS_WARNING_KOBO,
	};
}

/** Online Takings for the Admin dashboard. */
export async function onlineTakings(db: D1Database): Promise<OnlineTakings> {
	return takingsFrom((await db.prepare(`SELECT ${ONLINE_TAKINGS_SQL} AS kobo`).first<number>("kobo")) ?? 0);
}
