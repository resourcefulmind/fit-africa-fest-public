import { sha256 } from "./crypto";
import type { Role, StaffMember } from "./roles";

/** The session cookie. `__Host-` makes browsers refuse it unless Secure, Path=/ and no Domain. */
export const SESSION_COOKIE = "__Host-ffa_session";

/** Admin and Rep sessions last a week. */
export const STAFF_SESSION_MS = 7 * 24 * 60 * 60 * 1000;

/** Door sessions end at 04:00 WAT on 6 December 2026, when the after party ends (spec: Design > Door). */
export const DOOR_SESSION_END = Date.parse("2026-12-06T04:00:00+01:00");

/** When a session opened at `now` for `role` ends. */
export function sessionEnd(role: Role, now: number): number {
	const end = now + STAFF_SESSION_MS;
	return role === "door" ? Math.min(end, DOOR_SESSION_END) : end;
}

/**
 * The active staff member a session cookie belongs to, or null when the
 * cookie is missing, unknown or expired, or the staff member was removed.
 * Role is read fresh on every request.
 */
export async function staffForSession(db: D1Database, token: string | undefined, now: number): Promise<StaffMember | null> {
	if (!token) return null;
	return db
		.prepare(
			`SELECT s.id, s.email, s.name, s.role
			   FROM sessions x JOIN staff s ON s.id = x.staff_id
			  WHERE x.token_hash = ?1 AND x.expires_at > ?2 AND s.active = 1`,
		)
		.bind(await sha256(token), now)
		.first<StaffMember>();
}

/** Ends the session behind a cookie (sign-out). */
export async function endSession(db: D1Database, token: string | undefined): Promise<void> {
	if (!token) return;
	await db.prepare(`DELETE FROM sessions WHERE token_hash = ?1`).bind(await sha256(token)).run();
}
