import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { CANCELLED_TICKET_EMAIL } from "../outbox/email";

/**
 * Cancelling a paid Registration because the Guest asked for their money back
 * (spec: Decisions > Changes). The Registration becomes `cancelled`: its
 * Places and any room go back on sale (every count takes `paid` only), both
 * Tickets stop working, and an online payment it holds goes on the Refunds
 * list for the finance lead. An Assisted Sale stays in the Rep's balance,
 * because the finance lead returns the money, not the Rep. Allowed at any
 * time, and never undone: the Places may have sold again.
 */

export type CancelField = "note" | "confirm";

export type CancelResult =
	| { ok: true }
	| { ok: false; reason: "invalid"; fields: CancelField[] }
	/** Not an active Admin. */
	| { ok: false; reason: "forbidden" }
	/** No paid Registration with that id. */
	| { ok: false; reason: "not-found" }
	| { ok: false; reason: "already-cancelled" };

const NOTE_MAX = 200;

/**
 * Cancels the Registration and logs it, with any of its emails still waiting
 * cancelled in the same batch. One UPDATE checks the Admin and that the
 * Registration is still paid, so a double click cancels once.
 */
export async function cancelRegistration(
	db: D1Database,
	registrationId: string,
	input: { note: string; confirmed: boolean },
	admin: StaffMember,
	now: number,
): Promise<CancelResult> {
	const note = input.note.trim();
	const fields: CancelField[] = [];
	if (note.length === 0 || note.length > NOTE_MAX) fields.push("note");
	if (!input.confirmed) fields.push("confirm");
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };

	const [cancelled] = await db.batch([
		db
			.prepare(
				`UPDATE registrations SET status = 'cancelled', cancelled_at = ?2, cancelled_by = ?3, cancel_note = ?4
				  WHERE id = ?1 AND status = 'paid'
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?3 AND role = 'admin' AND active = 1)`,
			)
			.bind(registrationId, now, admin.id, note),
		auditAfter(db, {
			by: admin.id,
			action: "registration.cancelled",
			subject: "registration",
			subjectId: registrationId,
			detail: { note },
			now,
		}),
		// The Ticket emails and room links still waiting would send a cancelled
		// Ticket, or a link to pay for a room on it. Only this cancellation's
		// own batch reaches them: `cancelled_at = ?2` is false if it was refused.
		db
			.prepare(
				`UPDATE outbox SET status = 'failed', last_error = ?3
				  WHERE status = 'pending'
				    AND (ticket_id IN (SELECT id FROM tickets WHERE registration_id = ?1)
				         OR payment_reference IN (SELECT reference FROM payment_attempts WHERE registration_id = ?1))
				    AND EXISTS (SELECT 1 FROM registrations WHERE id = ?1 AND status = 'cancelled' AND cancelled_at = ?2)`,
			)
			.bind(registrationId, now, CANCELLED_TICKET_EMAIL.cancelled),
	]);
	if (cancelled.meta.changes === 1) return { ok: true };

	// Nothing was written: say why.
	const row = await db
		.prepare(
			`SELECT EXISTS (SELECT 1 FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1) AS isAdmin,
			        (SELECT status FROM registrations WHERE id = ?2) AS status`,
		)
		.bind(admin.id, registrationId)
		.first<{ isAdmin: number; status: string | null }>();
	if (!row?.isAdmin) return { ok: false, reason: "forbidden" };
	if (row.status === "cancelled") return { ok: false, reason: "already-cancelled" };
	return { ok: false, reason: "not-found" };
}
