/** What an audit entry is about (spec: Design > Data (D1) > audit_log). */
export type AuditSubject = "registration" | "ticket" | "handover" | "setting" | "staff" | "enquiry" | "promoter";

/**
 * What each action means, in the words the audit log and the Admin
 * dashboard's Recent activity show. Add a label with every new action.
 */
export const AUDIT_LABELS: Record<string, string> = {
	"sale.recorded": "Assisted Sale recorded",
	"handover.recorded": "Handover recorded",
	"ticket.mailing_list_changed": "Mailing List answer on a Ticket page",
	"ticket.email_resent": "Ticket email queued again",
	"ticket.renamed": "Name changed",
	"ticket.contact_changed": "Phone or email changed",
	"guest.swapped": "Guest swapped",
	"plus_one.added": "Plus-One added",
	"plus_one.swapped": "Plus-One swapped",
	"room.added": "Room added",
	"room.removed": "Room removed",
	"room.link_made": "Room payment link made",
	"room.paid": "Room paid online and added",
	"room.needs_refund": "Room paid online but no longer free: needs refund",
	"room.sold": "Room sold later by a Rep",
	"settings.changed": "Setting changed",
	"settings.price_frozen": "Price frozen by the first paid sale",
	"settings.squad_price_frozen": "Squad price frozen by the first paid Squad",
	"registration.paid": "Online payment confirmed",
	"registration.needs_refund": "Paid after the Hold ended: needs refund",
	"registration.hold_expired": "Hold expired unpaid",
	"registration.refunded": "Payment refunded by hand",
	"registration.share_refunded": "Squad share refunded by hand",
	"registration.cancelled": "Registration cancelled for a refund",
	"staff.added": "Staff added",
	"staff.removed": "Staff removed",
	"staff.role_changed": "Role changed",
	"setting.changed": "Setting changed",
	"enquiry.handled": "Partner enquiry marked handled",
	"promoter.created": "Promoter Code created",
	"promoter.changed": "Promoter Code changed",
	"promoter.link_renewed": "Promoter's private link replaced",
	"squad.renamed": "Squad renamed",
	"committee.issued": "Committee Guest issued",
};

/** The label for `action`, or the action itself when it has none yet. */
export function auditLabel(action: string): string {
	return AUDIT_LABELS[action] ?? action;
}

/** A SQL expression and its `?` parameters, for a value only the database knows yet. */
export interface SqlValue {
	sql: string;
	params: readonly unknown[];
}

export interface AuditEntry {
	/** The staff member making the change, or null for the system (webhook, cron). */
	by: number | null;
	/** `<thing>.<past-tense verb>`, e.g. `sale.recorded`. */
	action: string;
	subject: AuditSubject;
	/** The Ticket, Registration or Handover id, the setting's column name, the staff id or the enquiry id. */
	subjectId: string | number | SqlValue;
	/** What changed. Keep personal data out where possible. */
	detail?: Record<string, unknown>;
	now: number;
	/** A further SQL condition the entry needs, checked in the same statement. */
	when?: SqlValue;
}

/**
 * The audit statement for a change. Put it in the same `db.batch` as the
 * change, **immediately after** the statement that makes it: it inserts a row
 * only when that statement changed at least one row (SQLite `changes()`), so
 * a refused or replayed write is never logged and a logged write is never lost.
 *
 *     await db.batch([db.prepare(`UPDATE ...`).bind(...), auditAfter(db, { by, action, subject, subjectId, now })]);
 */
export function auditAfter(db: D1Database, entry: AuditEntry): D1PreparedStatement {
	const subject =
		typeof entry.subjectId === "object" ? entry.subjectId : { sql: "?", params: [String(entry.subjectId)] };
	return db
		.prepare(
			`INSERT INTO audit_log (at, actor_id, action, subject_type, subject_id, detail)
			 SELECT ?, ?, ?, ?, CAST(${subject.sql} AS TEXT), ? WHERE changes() > 0${entry.when ? ` AND (${entry.when.sql})` : ""}`,
		)
		.bind(
			entry.now,
			entry.by,
			entry.action,
			entry.subject,
			...subject.params,
			entry.detail === undefined ? null : JSON.stringify(entry.detail),
			...(entry.when?.params ?? []),
		);
}

/** An audit entry as the Admin audit page shows it. */
export interface AuditRecord {
	id: number;
	at: number;
	actorId: number | null;
	/** Null for the system. */
	actorName: string | null;
	action: string;
	subject: AuditSubject;
	subjectId: string;
	detail: Record<string, unknown> | null;
}

/** Audit entries, newest first; `before` (an entry id) pages back through older ones. */
export async function listAudit(
	db: D1Database,
	{ limit = 100, before }: { limit?: number; before?: number } = {},
): Promise<AuditRecord[]> {
	const { results } = await db
		.prepare(
			`SELECT a.id, a.at, a.actor_id AS actorId, s.name AS actorName, a.action,
			        a.subject_type AS subject, a.subject_id AS subjectId, a.detail
			   FROM audit_log a LEFT JOIN staff s ON s.id = a.actor_id
			  WHERE ?1 IS NULL OR a.id < ?1
			  ORDER BY a.id DESC
			  LIMIT ?2`,
		)
		.bind(before ?? null, limit)
		.all<Omit<AuditRecord, "detail"> & { detail: string | null }>();
	return results.map((row) => ({ ...row, detail: row.detail === null ? null : JSON.parse(row.detail) }));
}
