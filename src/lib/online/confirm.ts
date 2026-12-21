import { auditAfter } from "../audit";
import { queueTicketEmails } from "../outbox/email";
import { queueTicketWhatsapps } from "../outbox/whatsapp";
import { roomPaymentStatements } from "../rooms/later";
import { roomKeptOnPaymentSql } from "../rooms/rooms";
import { plusOneTicketInsert } from "../sales/plus-one";
import { newTicketCode } from "../sales/ticket-code";
import { freezePriceAfterPaid } from "../settings";
import { codeAllowsPaymentSql } from "../promoters/promoters";
import { upgradeSweatPasses } from "../sweat/passes";
import { freezeSquadPriceAfterPaid } from "../squads/settings";
import { verifyTransaction, type PaystackConfig, type VerifiedTransaction } from "./paystack";

export type ConfirmResult =
	| { outcome: "paid"; registrationId: string }
	/**
	 * Paid after the Hold ended when the Places had gone or its Promoter Code was past its limit, or a room payment
	 * when the room could no longer be attached: an Admin refunds it by hand.
	 */
	| { outcome: "needs-refund"; registrationId: string }
	/** Paystack has not (yet) taken the money for this reference. */
	| { outcome: "not-paid" }
	/** Paystack took money that is not exactly what this attempt asked for, fee included. */
	| { outcome: "mismatch" }
	/** Not a reference we issued, or one Paystack does not know. */
	| { outcome: "unknown" }
	/** Paystack's verify API could not answer: nothing was written, try again. */
	| { outcome: "unavailable" };

interface Attempt {
	registrationId: string;
	/** What Paystack must have taken: the amount due, or for a room the room price when the link was made, plus Paystack's fee. */
	amountKobo: number;
	purpose: "ticket" | "room";
	/** The room payment that attached the Registration's room, if any. */
	roomReference: string | null;
	status: "held" | "paid" | "expired" | "needs_refund" | "cancelled";
	hasPlusOne: number;
	plusOneName: string | null;
	plusOnePhone: string | null;
	plusOneEmail: string | null;
	recorded: number | null;
	/** Set when the payment is a Squad Lead's, for the whole Squad. */
	squadId: string | null;
}

/**
 * Confirms the payment behind `reference` with Paystack's verify API and, if
 * it is exactly what this Registration owes (status success, NGN, the amount
 * due, the same reference), records it and issues the Tickets in one batch:
 * the `payments` row, the flip to `paid`, the Guest's and Plus-One's Tickets,
 * the price freeze and the Ticket emails. A payment that arrives after the
 * Hold ended still gets its Tickets if the Places are free and any Promoter
 * Code would end at most one over its limit, and is marked
 * `needs_refund` otherwise. A reference already in `payments` is answered
 * from our own records without calling Paystack, so replays change nothing.
 *
 * The browser never calls this with an outcome of its own: the webhook and
 * the confirmation page's polling both end here, and only Paystack's answer
 * to our server decides.
 */
export async function confirmPayment(
	db: D1Database,
	paystack: PaystackConfig,
	reference: string,
	now: number,
): Promise<ConfirmResult> {
	const attempt = await db
		.prepare(
			`SELECT a.registration_id AS registrationId, a.purpose, r.room_reference AS roomReference,
			        a.amount_kobo AS amountKobo, r.status,
			        r.has_plus_one AS hasPlusOne, r.plus_one_name AS plusOneName,
			        r.plus_one_phone AS plusOnePhone, r.plus_one_email AS plusOneEmail, r.squad_id AS squadId,
			        (SELECT 1 FROM payments p WHERE p.reference = a.reference) AS recorded
			   FROM payment_attempts a JOIN registrations r ON r.id = a.registration_id
			  WHERE a.reference = ?1`,
		)
		.bind(reference)
		.first<Attempt>();
	if (attempt === null) return { outcome: "unknown" };
	if (attempt.recorded) {
		return attempt.purpose === "room" ? roomSettled(attempt, reference) : settled(attempt.registrationId, attempt.status);
	}

	const verified = await verifyTransaction(paystack, reference);
	if (!verified.ok) {
		if (verified.reason === "not-found") return { outcome: "unknown" };
		console.error("paystack verify", reference, verified.message);
		return { outcome: "unavailable" };
	}
	const tx = verified.transaction;
	if (tx.status !== "success") return { outcome: "not-paid" };
	if (tx.currency !== "NGN" || tx.amount !== attempt.amountKobo || tx.reference !== reference) {
		console.error("paystack mismatch", reference, JSON.stringify({ currency: tx.currency, amount: tx.amount, reference: tx.reference }));
		return { outcome: "mismatch" };
	}

	const id = attempt.registrationId;
	if (attempt.purpose === "room") {
		await db.batch(roomPaymentStatements(db, id, tx, now));
		const roomReference = await db
			.prepare(`SELECT room_reference FROM registrations WHERE id = ?1`)
			.bind(id)
			.first<string | null>("room_reference");
		return roomSettled({ registrationId: id, roomReference }, reference);
	}
	if (attempt.squadId !== null) {
		await db.batch(await squadPaymentStatements(db, attempt.squadId, id, reference, tx, now));
		const after = await db.prepare(`SELECT status FROM registrations WHERE id = ?1`).bind(id).first<Attempt["status"]>("status");
		return settled(id, after ?? "held");
	}
	const plusOne =
		attempt.hasPlusOne === 1 && attempt.plusOneName !== null && attempt.plusOnePhone !== null
			? { name: attempt.plusOneName, phone: attempt.plusOnePhone, email: attempt.plusOneEmail }
			: null;
	// Places taken by everyone else; this Registration adds its own on top.
	const othersTaken = `(SELECT COALESCE(SUM(1 + o.has_plus_one), 0) FROM registrations o
	                       WHERE o.id <> ?1 AND (o.status = 'paid' OR (o.status = 'held' AND o.hold_expires_at > ?2)))`;

	await db.batch([
		db
			.prepare(
				`INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, paystack_id, fees_kobo, verified_at, raw)
				 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
				 ON CONFLICT (reference) DO NOTHING`,
			)
			.bind(reference, id, tx.amount, tx.currency, tx.channel, tx.id, tx.fees, now, JSON.stringify(tx.raw)),
		db
			.prepare(
				`UPDATE registrations SET status = 'paid', paid_at = ?2, paystack_reference = ?3
				  WHERE id = ?1 AND status IN ('held', 'expired')
				    AND ${othersTaken} + 1 + has_plus_one <= (SELECT capacity FROM settings WHERE id = 1)
				    -- A Promoter Code ends at most one over its limit (docs/specs/promoter-codes.md).
				    AND ${codeAllowsPaymentSql("registrations", "?2")}
				    AND ${roomKeptOnPaymentSql("?1", "?2")}`,
			)
			.bind(id, now, reference),
		auditAfter(db, {
			by: null,
			action: "registration.paid",
			subject: "registration",
			subjectId: id,
			detail: { amountKobo: tx.amount, channel: tx.channel },
			now,
		}),
		// The late-payment fallback: a no-op when the flip above succeeded.
		db
			.prepare(
				`UPDATE registrations SET status = 'needs_refund', paystack_reference = ?2
				  WHERE id = ?1 AND status IN ('held', 'expired')`,
			)
			.bind(id, reference),
		auditAfter(db, {
			by: null,
			action: "registration.needs_refund",
			subject: "registration",
			subjectId: id,
			detail: { amountKobo: tx.amount },
			now,
		}),
		db
			.prepare(
				`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
				 SELECT ?1, r.id, 'guest', r.guest_name, r.guest_phone, r.guest_email, ?2, ?3
				   FROM registrations r
				  WHERE r.id = ?4 AND r.status = 'paid'
				    AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.registration_id = r.id AND t.kind = 'guest')`,
			)
			.bind(crypto.randomUUID(), newTicketCode(), now, id),
		...(plusOne ? [plusOneTicketInsert(db, id, plusOne, newTicketCode(), now)] : []),
		...freezePriceAfterPaid(db, id, null, now),
		// Last, so it sees every Ticket this batch issued.
		queueTicketEmails(db, id, now),
		queueTicketWhatsapps(db, id, now),
		upgradeSweatPasses(db, id, now),
	]);

	const after = await db.prepare(`SELECT status FROM registrations WHERE id = ?1`).bind(id).first<Attempt["status"]>("status");
	return settled(id, after ?? "held");
}

/**
 * The batch that records a Squad's payment, made through its Squad Lead's
 * Registration `leadId` (docs/specs/squads.md, Design > Paying). One UPDATE
 * makes all five members paid only if the Places taken by everyone outside
 * the Squad leave room for all five, so every member gets the same answer;
 * otherwise the fallback marks all five `needs_refund`, never a mix. Then a
 * Guest Ticket per member, the price freezes, and per member the Ticket email
 * (only where the member gave an email), the WhatsApp message and the Free
 * Workout Pass upgrade. Only the Lead's Registration carries the reference,
 * since `paystack_reference` is unique.
 */
async function squadPaymentStatements(
	db: D1Database,
	squadId: string,
	leadId: string,
	reference: string,
	tx: VerifiedTransaction,
	now: number,
): Promise<D1PreparedStatement[]> {
	// The Lead first, then in form order: the five were inserted in that order in one batch.
	const { results } = await db
		.prepare(`SELECT id FROM registrations WHERE squad_id = ?1 ORDER BY id = ?2 DESC, rowid`)
		.bind(squadId, leadId)
		.all<{ id: string }>();
	const members = results.map((m) => m.id);
	// Places taken by everyone outside this Squad; the Squad adds its own on top.
	const othersTaken = `(SELECT COALESCE(SUM(1 + o.has_plus_one), 0) FROM registrations o
	                       WHERE o.squad_id IS NOT ?1 AND (o.status = 'paid' OR (o.status = 'held' AND o.hold_expires_at > ?2)))`;
	const squadTakes = `(SELECT SUM(1 + q.has_plus_one) FROM registrations q WHERE q.squad_id = ?1)`;
	// One audit entry per member, written only when the statement before it
	// changed them, each with that member's Squad share, so the five add up to
	// the Squad price rather than showing the whole payment five times.
	const auditEach = (action: string, status: "paid" | "needs_refund") =>
		db
			.prepare(
				`INSERT INTO audit_log (at, actor_id, action, subject_type, subject_id, detail)
				 SELECT ?2, NULL, ?3, 'registration', id,
				        json_object('amountKobo', amount_due, 'channel', ?4, 'squad', json('true'))
				   FROM registrations
				  WHERE squad_id = ?1 AND status = ?5 AND changes() > 0`,
			)
			.bind(squadId, now, action, tx.channel, status);

	return [
		db
			.prepare(
				`INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, paystack_id, fees_kobo, verified_at, raw)
				 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
				 ON CONFLICT (reference) DO NOTHING`,
			)
			.bind(reference, leadId, tx.amount, tx.currency, tx.channel, tx.id, tx.fees, now, JSON.stringify(tx.raw)),
		db
			.prepare(
				`UPDATE registrations SET status = 'paid', paid_at = ?2, paystack_reference = CASE WHEN id = ?3 THEN ?4 END
				  WHERE squad_id = ?1 AND status IN ('held', 'expired')
				    AND ${othersTaken} + ${squadTakes} <= (SELECT capacity FROM settings WHERE id = 1)`,
			)
			.bind(squadId, now, leadId, reference),
		auditEach("registration.paid", "paid"),
		// The late-payment fallback: a no-op when the flip above succeeded.
		db
			.prepare(
				`UPDATE registrations SET status = 'needs_refund', paystack_reference = CASE WHEN id = ?2 THEN ?3 END
				  WHERE squad_id = ?1 AND status IN ('held', 'expired')`,
			)
			.bind(squadId, leadId, reference),
		auditEach("registration.needs_refund", "needs_refund"),
		...members.map((member) =>
			db
				.prepare(
					`INSERT INTO tickets (id, registration_id, kind, name, phone, email, code, created_at)
					 SELECT ?1, r.id, 'guest', r.guest_name, r.guest_phone, r.guest_email, ?2, ?3
					   FROM registrations r
					  WHERE r.id = ?4 AND r.status = 'paid'
					    AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.registration_id = r.id AND t.kind = 'guest')`,
				)
				.bind(crypto.randomUUID(), newTicketCode(), now, member),
		),
		...freezePriceAfterPaid(db, leadId, null, now),
		...freezeSquadPriceAfterPaid(db, leadId, null, now),
		// Last, so they see every Ticket this batch issued.
		...members.flatMap((member) => [queueTicketEmails(db, member, now), queueTicketWhatsapps(db, member, now), upgradeSweatPasses(db, member, now)]),
	];
}

/** A room payment bought the room only if it is the one that attached it; any other is refunded. */
function roomSettled(attempt: Pick<Attempt, "registrationId" | "roomReference">, reference: string): ConfirmResult {
	return { outcome: attempt.roomReference === reference ? "paid" : "needs-refund", registrationId: attempt.registrationId };
}

function settled(registrationId: string, status: Attempt["status"]): ConfirmResult {
	// A cancelled Registration's payment is on the Refunds list, so a repeated
	// notice for it is answered like a payment that bought nothing.
	if (status === "needs_refund" || status === "cancelled") return { outcome: "needs-refund", registrationId };
	if (status === "paid") return { outcome: "paid", registrationId };
	// Recorded but neither paid nor refundable cannot happen: the batch decides one or the other.
	return { outcome: "unavailable" };
}
