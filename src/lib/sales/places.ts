/**
 * People holding a Place at instant `now` (an SQL parameter such as `?9`):
 * one per `paid` Registration plus its Plus-One, and the same for each `held`
 * Registration whose Hold has not expired. `expired` and `needs_refund` take
 * none. Embed this in the statement that writes, never in a separate read
 * before it: D1 runs one statement at a time, so the count and the write
 * cannot be split by another request.
 */
export function placesTakenSql(now: string): string {
	return `(SELECT COALESCE(SUM(1 + r.has_plus_one), 0) FROM registrations r
	          WHERE r.status = 'paid' OR (r.status = 'held' AND r.hold_expires_at > ${now}))`;
}

/** Places still free at `now`, for display only: the write re-checks. */
export async function placesLeft(db: D1Database, now: number): Promise<number> {
	const left = await db
		.prepare(`SELECT s.capacity - ${placesTakenSql("?1")} AS left FROM settings s WHERE s.id = 1`)
		.bind(now)
		.first<number>("left");
	return Math.max(0, left ?? 0);
}
