import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { placeholderEmailSql } from "./paystack";

/**
 * A verified Paystack payment that did not buy the Tickets, so an Admin
 * refunds it by hand from the Paystack dashboard (spec: Decisions > Late
 * payment). `late`: paid after the Hold ended when the Places had gone or
 * its Promoter Code was past its limit (the
 * Registration is `needs_refund`). `room`: a room paid for later (#11) that
 * could not be attached (the Room Block was full or the Room Cut-off had
 * passed). `cancelled`: a payment on a Registration an Admin cancelled
 * because the Guest asked for their money back. `paid-twice`: a second
 * payment for a Registration another payment already settled.
 * `squad-share`: one cancelled member of a paid Squad, the Squad Lead
 * included, whose Squad share goes back as part of the Squad's payment
 * (docs/specs/squads.md, Decisions > One member's Cancellation); the rest of
 * that payment still buys the other members' Tickets.
 */
export interface RefundDue {
	/** The Paystack payment to refund from: for a `squad-share`, the Squad's one payment, on the Squad Lead's Registration. */
	reference: string;
	/** The Registration the money is for: for a `squad-share`, the cancelled member's. */
	registrationId: string;
	reason: "late" | "cancelled" | "room" | "paid-twice" | "squad-share";
	/** What to refund: the payment, or for a `squad-share` the member's Squad share (`amount_due`). */
	amountKobo: number;
	/** When our server verified the payment. */
	paidAt: number;
	/** The Guest the Registration names now, who may not be the payer: an Admin can swap the Guest after a payment. */
	guestName: string;
	guestPhone: string;
	guestEmail: string | null;
	/**
	 * The customer email on Paystack's record of the payment, the person the
	 * refund goes back to; null when Paystack sent none, or it is our own
	 * placeholder for a Guest without an email.
	 */
	payerEmail: string | null;
	/** Set once an Admin has recorded the refund. */
	refund: { at: number; byName: string; note: string } | null;
}

/**
 * Every payment that did not settle its Registration, as SQL over `payments p
 * JOIN registrations r`. A Squad's payment that bought its Tickets stays
 * settled when its Squad Lead is cancelled: a cancelled member gets their
 * Squad share back (`SQUAD_PAYMENTS`), never the whole Squad's payment.
 */
const NOT_SETTLING = `NOT ((r.status = 'paid' AND (p.reference IS r.paystack_reference OR p.reference IS r.room_reference))
                           OR (r.status = 'cancelled' AND r.squad_id IS NOT NULL AND p.reference IS r.paystack_reference))`;

/**
 * Each member of a Squad with its payment, as SQL rows `m` (the member) and
 * `p` (the Squad's payment, on the Squad Lead's Registration). An Assisted
 * Squad has no payment, so its members are not here: like any Assisted Sale,
 * its money is the finance lead's to return.
 */
const LEAD_PAYMENT = `JOIN registrations lead ON lead.id = q.lead_registration_id
	JOIN payments p ON p.reference = lead.paystack_reference`;
const SQUAD_PAYMENTS = `registrations m JOIN squads q ON q.id = m.squad_id ${LEAD_PAYMENT}`;

/** A member whose Squad share is due back: cancelled, from a Squad that paid (its payment confirmed it, so it bought Tickets). */
const SHARE_DUE = `m.status = 'cancelled'`;

/** How many payments and Squad shares are still to refund (not yet marked refunded), as an SQL value. */
export const REFUNDS_TO_DO_SQL = `((SELECT COUNT(*) FROM payments p JOIN registrations r ON r.id = p.registration_id
                                     WHERE p.refunded_at IS NULL AND ${NOT_SETTLING})
                                  + (SELECT COUNT(*) FROM ${SQUAD_PAYMENTS} WHERE m.share_refunded_at IS NULL AND ${SHARE_DUE}))`;

/** Payments to refund: those still to do first, oldest first, then those done. */
export async function refundsDue(db: D1Database): Promise<RefundDue[]> {
	return toRefundsDue(await refundsDueStatement(db).all<RefundDueRow>());
}

/** The rows behind `refundsDue`, as one statement for a `db.batch`; turn them into refunds with `toRefundsDue`. */
export type RefundDueRow = Omit<RefundDue, "refund"> & { refundedAt: number | null; refundedByName: string | null; refundNote: string | null };

export function toRefundsDue({ results }: { results: RefundDueRow[] }): RefundDue[] {
	return results.map(({ refundedAt, refundedByName, refundNote, ...row }) => ({
		...row,
		refund: refundedAt === null ? null : { at: refundedAt, byName: refundedByName ?? "", note: refundNote ?? "" },
	}));
}

export function refundsDueStatement(db: D1Database): D1PreparedStatement {
	const payerEmail = `CASE WHEN ${placeholderEmailSql("json_extract(p.raw, '$.customer.email')")} THEN NULL
	                         ELSE json_extract(p.raw, '$.customer.email') END`;
	return db.prepare(
		`SELECT * FROM (
		   SELECT p.reference, p.registration_id AS registrationId,
		          CASE WHEN r.status = 'needs_refund' AND p.reference = r.paystack_reference THEN 'late'
		               WHEN r.status = 'cancelled' THEN 'cancelled'
		               WHEN a.purpose = 'room' THEN 'room' ELSE 'paid-twice' END AS reason,
		          p.amount_kobo AS amountKobo, p.verified_at AS paidAt,
		          r.guest_name AS guestName, r.guest_phone AS guestPhone, r.guest_email AS guestEmail,
		          ${payerEmail} AS payerEmail,
		          p.refunded_at AS refundedAt, s.name AS refundedByName, p.refund_note AS refundNote
		     FROM payments p
		     JOIN registrations r ON r.id = p.registration_id
		     JOIN payment_attempts a ON a.reference = p.reference
		     LEFT JOIN staff s ON s.id = p.refunded_by
		    WHERE ${NOT_SETTLING}
		   UNION ALL
		   SELECT p.reference, m.id, 'squad-share', m.amount_due, p.verified_at,
		          m.guest_name, m.guest_phone, m.guest_email, ${payerEmail},
		          m.share_refunded_at, s.name, m.share_refund_note
		     FROM ${SQUAD_PAYMENTS}
		     LEFT JOIN staff s ON s.id = m.share_refunded_by
		    WHERE ${SHARE_DUE}
		 )
		 ORDER BY refundedAt IS NOT NULL, paidAt, reference, guestName`,
	);
}

export type MarkRefundedResult =
	| { ok: true }
	| { ok: false; reason: "invalid"; fields: ["note"] }
	/** Not an active Admin. */
	| { ok: false; reason: "forbidden" }
	/** Not a payment on the refund list. */
	| { ok: false; reason: "not-found" }
	| { ok: false; reason: "already-refunded" };

/**
 * Records that an Admin refunded a payment on the list, with their note, and
 * logs it. One UPDATE checks the Admin, that the payment needs refunding and
 * that nobody has marked it yet, so a double click records it once.
 */
export async function markRefunded(
	db: D1Database,
	input: { reference: string; note: string },
	admin: StaffMember,
	now: number,
): Promise<MarkRefundedResult> {
	const note = input.note.trim();
	if (note.length === 0 || note.length > 200) return { ok: false, reason: "invalid", fields: ["note"] };

	const due = `EXISTS (SELECT 1 FROM registrations r WHERE r.id = p.registration_id AND ${NOT_SETTLING})`;
	// For the log only: a payment's amount never changes once recorded.
	const amountKobo = await db
		.prepare(`SELECT amount_kobo FROM payments WHERE reference = ?1`)
		.bind(input.reference)
		.first<number>("amount_kobo");
	const [marked] = await db.batch([
		db
			.prepare(
				`UPDATE payments AS p SET refunded_at = ?2, refunded_by = ?3, refund_note = ?4
				  WHERE p.reference = ?1 AND p.refunded_at IS NULL AND ${due}
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?3 AND role = 'admin' AND active = 1)`,
			)
			.bind(input.reference, now, admin.id, note),
		auditAfter(db, {
			by: admin.id,
			action: "registration.refunded",
			subject: "registration",
			subjectId: { sql: "(SELECT registration_id FROM payments WHERE reference = ?)", params: [input.reference] },
			detail: { reference: input.reference, amountKobo, note },
			now,
		}),
	]);
	if (marked.meta.changes === 1) return { ok: true };

	// Nothing was written: say why.
	const [isAdmin, payment] = await db.batch<{ ok: number } | { refundedAt: number | null }>([
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
		db.prepare(`SELECT p.refunded_at AS refundedAt FROM payments p WHERE p.reference = ?1 AND ${due}`).bind(input.reference),
	]);
	if (isAdmin.results.length === 0) return { ok: false, reason: "forbidden" };
	const row = payment.results[0] as { refundedAt: number | null } | undefined;
	if (row === undefined) return { ok: false, reason: "not-found" };
	return { ok: false, reason: "already-refunded" };
}

/**
 * Records that an Admin refunded a cancelled member's Squad share from the
 * Squad's payment, with their note, on that member's Registration, and logs
 * it. One UPDATE checks the Admin, that the share is due and that nobody has
 * marked it yet, so a double click records it once.
 */
export async function markShareRefunded(
	db: D1Database,
	input: { registrationId: string; note: string },
	admin: StaffMember,
	now: number,
): Promise<MarkRefundedResult> {
	const note = input.note.trim();
	if (note.length === 0 || note.length > 200) return { ok: false, reason: "invalid", fields: ["note"] };

	const due = `${SHARE_DUE} AND EXISTS (SELECT 1 FROM squads q ${LEAD_PAYMENT} WHERE q.id = m.squad_id)`;
	// For the log only: neither the Squad's payment nor a member's share changes once paid.
	const share = await db
		.prepare(`SELECT p.reference, m.amount_due AS amountKobo FROM ${SQUAD_PAYMENTS} WHERE m.id = ?1`)
		.bind(input.registrationId)
		.first<{ reference: string; amountKobo: number }>();
	const [marked] = await db.batch([
		db
			.prepare(
				`UPDATE registrations AS m SET share_refunded_at = ?2, share_refunded_by = ?3, share_refund_note = ?4
				  WHERE m.id = ?1 AND m.share_refunded_at IS NULL AND ${due}
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?3 AND role = 'admin' AND active = 1)`,
			)
			.bind(input.registrationId, now, admin.id, note),
		auditAfter(db, {
			by: admin.id,
			action: "registration.share_refunded",
			subject: "registration",
			subjectId: input.registrationId,
			detail: { reference: share?.reference ?? null, amountKobo: share?.amountKobo ?? null, note },
			now,
		}),
	]);
	if (marked.meta.changes === 1) return { ok: true };

	// Nothing was written: say why.
	const [isAdmin, member] = await db.batch<{ ok: number } | { refundedAt: number | null }>([
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
		db.prepare(`SELECT m.share_refunded_at AS refundedAt FROM registrations m WHERE m.id = ?1 AND ${due}`).bind(input.registrationId),
	]);
	if (isAdmin.results.length === 0) return { ok: false, reason: "forbidden" };
	const row = member.results[0] as { refundedAt: number | null } | undefined;
	if (row === undefined) return { ok: false, reason: "not-found" };
	return { ok: false, reason: "already-refunded" };
}
