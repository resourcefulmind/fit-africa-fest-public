import { auditAfter } from "../audit";
import type { Role, StaffMember } from "./roles";

/** Trims and lower-cases an email address so lookups are case-insensitive. */
export function normaliseEmail(email: string): string {
	return email.trim().toLowerCase();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface StaffRow {
	id: number;
	email: string;
	name: string;
	role: Role;
}

/** Active staff, Admins first, then by name. */
export async function listStaff(db: D1Database): Promise<StaffMember[]> {
	const { results } = await db
		.prepare(
			`SELECT id, email, name, role FROM staff WHERE active = 1
			  ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'rep' THEN 1 ELSE 2 END, name, email`,
		)
		.all<StaffRow>();
	return results;
}

/** The active staff member with this email, or null when not on the allowlist. */
export async function findActiveStaff(db: D1Database, email: string): Promise<StaffMember | null> {
	return db
		.prepare(`SELECT id, email, name, role FROM staff WHERE email = ?1 AND active = 1`)
		.bind(normaliseEmail(email))
		.first<StaffRow>();
}

export type StaffChange = { ok: true } | { ok: false; reason: "exists" | "invalid" | "last-admin" | "not-found" };

/**
 * Puts an email on the staff allowlist. A previously removed address comes
 * back with the new name and role; an active one is refused. `by` is the
 * Admin making the change, for the audit log (null for the system).
 */
export async function addStaff(
	db: D1Database,
	input: { email: string; name: string; role: Role },
	now: number,
	by: number | null = null,
): Promise<StaffChange> {
	const email = normaliseEmail(input.email);
	const name = input.name.trim();
	if (!EMAIL.test(email) || name.length === 0 || name.length > 100 || email.length > 254) {
		return { ok: false, reason: "invalid" };
	}

	const [result] = await db.batch([
		db
			.prepare(
				`INSERT INTO staff (email, name, role, active, created_at) VALUES (?1, ?2, ?3, 1, ?4)
				 ON CONFLICT (email) DO UPDATE SET name = excluded.name, role = excluded.role, active = 1
				  WHERE staff.active = 0`,
			)
			.bind(email, name, input.role, now),
		auditAfter(db, {
			by,
			action: "staff.added",
			subject: "staff",
			subjectId: { sql: "(SELECT id FROM staff WHERE email = ?)", params: [email] },
			detail: { email, role: input.role },
			now,
		}),
	]);
	return result.meta.changes === 1 ? { ok: true } : { ok: false, reason: "exists" };
}

// True when staff `?1` is not an active Admin, or another active Admin exists.
const LEAVES_AN_ADMIN = `(
	NOT EXISTS (SELECT 1 FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1)
	OR EXISTS (SELECT 1 FROM staff WHERE role = 'admin' AND active = 1 AND id <> ?1)
)`;

/**
 * Takes a staff member off the allowlist and ends their sessions at once.
 * Refused when they are the last active Admin.
 */
export async function removeStaff(
	db: D1Database,
	id: number,
	by: number | null = null,
	now: number = Date.now(),
): Promise<StaffChange> {
	const [removed] = await db.batch([
		db.prepare(`UPDATE staff SET active = 0 WHERE id = ?1 AND active = 1 AND ${LEAVES_AN_ADMIN}`).bind(id),
		auditAfter(db, { by, action: "staff.removed", subject: "staff", subjectId: id, now }),
		db.prepare(`DELETE FROM sessions WHERE staff_id = ?1 AND (SELECT active FROM staff WHERE id = ?1) = 0`).bind(id),
	]);
	if (removed.meta.changes === 1) return { ok: true };
	return explainRefusal(db, id);
}

/**
 * Changes a staff member's role and ends their sessions, so the next sign-in
 * gets a session of the right length (Door sessions end on 5 December).
 * Refused when it would demote the last active Admin.
 */
export async function changeRole(
	db: D1Database,
	id: number,
	role: Role,
	by: number | null = null,
	now: number = Date.now(),
): Promise<StaffChange> {
	const current = await db.prepare(`SELECT role FROM staff WHERE id = ?1 AND active = 1`).bind(id).first<{ role: Role }>();
	if (current === null) return { ok: false, reason: "not-found" };
	if (current.role === role) return { ok: true };

	const [changed] = await db.batch([
		db.prepare(`UPDATE staff SET role = ?2 WHERE id = ?1 AND active = 1 AND ${LEAVES_AN_ADMIN}`).bind(id, role),
		auditAfter(db, { by, action: "staff.role_changed", subject: "staff", subjectId: id, detail: { role }, now }),
		db
			.prepare(`DELETE FROM sessions WHERE staff_id = ?1 AND EXISTS (SELECT 1 FROM staff WHERE id = ?1 AND role = ?2)`)
			.bind(id, role),
	]);
	return changed.meta.changes === 1 ? { ok: true } : explainRefusal(db, id);
}

async function explainRefusal(db: D1Database, id: number): Promise<StaffChange> {
	const row = await db.prepare(`SELECT 1 FROM staff WHERE id = ?1 AND active = 1`).bind(id).first();
	return { ok: false, reason: row === null ? "not-found" : "last-admin" };
}

/**
 * Adds the comma-separated addresses from the BOOTSTRAP_ADMIN_EMAILS secret as
 * Admins. An address already in the table, active or removed, is left alone,
 * so an Admin can later change or remove a bootstrap Admin for good.
 */
export async function bootstrapAdmins(db: D1Database, list: string | undefined, now: number): Promise<void> {
	const emails = (list ?? "")
		.split(",")
		.map(normaliseEmail)
		.filter((email) => EMAIL.test(email));
	if (emails.length === 0) return;

	await db.batch(
		emails.flatMap((email) => [
			db
				.prepare(
					`INSERT INTO staff (email, name, role, active, created_at) VALUES (?1, ?2, 'admin', 1, ?3)
					 ON CONFLICT (email) DO NOTHING`,
				)
				.bind(email, email.split("@")[0], now),
			auditAfter(db, {
				by: null,
				action: "staff.added",
				subject: "staff",
				subjectId: { sql: "(SELECT id FROM staff WHERE email = ?)", params: [email] },
				detail: { email, role: "admin", bootstrap: true },
				now,
			}),
		]),
	);
}
