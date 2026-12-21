import { utcDayStart } from "../email/quota";

/**
 * Deletes expired sessions, and sign-in links that have expired and were
 * made before today (UTC). Today's links stay even once used or expired,
 * because the daily sign-in limits count them. Run by the minute cron.
 */
export async function deleteExpiredSignIns(db: D1Database, now: number): Promise<{ sessions: number; links: number }> {
	const [sessions, links] = await db.batch([
		db.prepare(`DELETE FROM sessions WHERE expires_at <= ?1`).bind(now),
		db.prepare(`DELETE FROM login_tokens WHERE expires_at <= ?1 AND created_at < ?2`).bind(now, utcDayStart(now)),
	]);
	return { sessions: sessions.meta.changes, links: links.meta.changes };
}
