import type { TicketKind } from "../sales/tickets";
import { confirmPayment } from "./confirm";
import type { PaystackConfig } from "./paystack";

/** The confirmation page asks Paystack about a reference at most this often, however often it polls us. */
export const POLL_VERIFY_MS = 10_000;

/** What our own references look like: `ffa-<registration uuid>-<attempt>`. */
export const REFERENCE = /^ffa-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-\d{1,4}$/;

export type RegistrationState =
	/** Held, and no verified payment yet. */
	| "waiting"
	| "paid"
	/** The Hold's 30 minutes passed with no verified payment. */
	| "ended"
	/** Paid after the Hold ended, with no Places left: an Admin refunds it. */
	| "needs-refund"
	/** An Admin cancelled the paid Registration because the Guest asked for their money back. */
	| "cancelled"
	| "unknown";

export interface RegistrationStatus {
	state: RegistrationState;
	/**
	 * The Guest's Ticket first, then the Plus-One's; empty until paid. `phone`
	 * is the holder's, for the WhatsApp button that sends a Plus-One their Ticket.
	 */
	tickets: { kind: TicketKind; name: string; code: string; phone: string | null; squadLead?: true }[];
	/** Accommodation: a room was booked with this Registration. */
	room: boolean;
	/**
	 * Present when the reference pays for a room added later (#11), not the
	 * Registration itself: `paid` then means the room is attached, and
	 * `needs-refund` that it could not be (rooms gone or closed).
	 */
	roomPayment?: true;
	/**
	 * Present when the Registration names a Plus-One and `tickets` is empty,
	 * so a page with no Tickets to count can still say "places" or "tickets".
	 */
	plusOne?: true;
	/**
	 * Present when the reference pays for a Squad (docs/specs/squads.md): its
	 * name, and `tickets` then holds all five members' Tickets once paid.
	 */
	squad?: { name: string };
}

/**
 * Where the Registration behind a Paystack reference stands, for the
 * confirmation page (`/register/done`). While it is unpaid, this asks
 * Paystack's verify API itself (from our server, never the browser), at most
 * once every `POLL_VERIFY_MS` per reference, so a webhook delayed by an
 * outage cannot strand a Guest who has paid.
 */
export async function registrationStatus(
	db: D1Database,
	paystack: PaystackConfig | null,
	reference: string,
	now: number,
): Promise<RegistrationStatus> {
	if (!REFERENCE.test(reference)) return { state: "unknown", tickets: [], room: false };
	const lookup = () =>
		db
			.prepare(
				`SELECT r.id, r.status, r.hold_expires_at AS holdExpiresAt, r.has_room AS hasRoom, r.has_plus_one AS hasPlusOne, a.purpose,
				        r.squad_id AS squadId, (SELECT q.name FROM squads q WHERE q.id = r.squad_id) AS squadName,
				        r.room_reference IS a.reference AS roomAttached,
				        EXISTS (SELECT 1 FROM payments p WHERE p.reference = a.reference) AS recorded
				   FROM payment_attempts a JOIN registrations r ON r.id = a.registration_id
				  WHERE a.reference = ?1`,
			)
			.bind(reference)
			.first<{
				id: string;
				status: "held" | "paid" | "expired" | "needs_refund" | "cancelled";
				holdExpiresAt: number | null;
				hasRoom: number;
				hasPlusOne: number;
				purpose: "ticket" | "room";
				squadId: string | null;
				squadName: string | null;
				roomAttached: number;
				recorded: number;
			}>();

	let row = await lookup();
	if (row === null) return { state: "unknown", tickets: [], room: false };

	const forRoom = row.purpose === "room";
	const unsettled = forRoom ? row.recorded === 0 : row.status === "held" || row.status === "expired";
	if (paystack !== null && unsettled) {
		const claimed = await db
			.prepare(
				`UPDATE payment_attempts SET checked_at = ?2
				  WHERE reference = ?1 AND (checked_at IS NULL OR checked_at <= ?2 - ?3)
				 RETURNING reference`,
			)
			.bind(reference, now, POLL_VERIFY_MS)
			.first();
		if (claimed !== null) {
			await confirmPayment(db, paystack, reference, now);
			row = (await lookup()) ?? row;
		}
	}

	const plusOne = row.hasPlusOne === 1 ? { plusOne: true as const } : {};
	// Its Tickets no longer work, whichever payment this page was opened for.
	if (row.status === "cancelled") return { state: "cancelled", tickets: [], room: false, ...plusOne };
	if (forRoom) {
		const tail = { room: row.hasRoom === 1, roomPayment: true as const };
		if (row.roomAttached === 1) return { state: "paid", tickets: await ticketsOf(db, row.id), ...tail };
		return { state: row.recorded === 1 ? "needs-refund" : "waiting", tickets: [], ...tail, ...plusOne };
	}

	const squad = row.squadName === null ? {} : { squad: { name: row.squadName } };
	if (row.status === "paid") {
		const tickets = row.squadId === null ? await ticketsOf(db, row.id) : await squadTicketsOf(db, row.squadId, row.id);
		return { state: "paid", tickets, room: row.hasRoom === 1, ...squad };
	}
	const room = row.hasRoom === 1;
	if (row.status === "needs_refund") return { state: "needs-refund", tickets: [], room, ...plusOne, ...squad };
	if (row.status === "expired" || (row.holdExpiresAt ?? 0) <= now) return { state: "ended", tickets: [], room, ...plusOne, ...squad };
	return { state: "waiting", tickets: [], room, ...plusOne, ...squad };
}

/** A paid Registration's Tickets, the Guest's first. */
async function ticketsOf(db: D1Database, registrationId: string): Promise<RegistrationStatus["tickets"]> {
	const { results } = await db
		.prepare(
			`SELECT kind, name, code, phone FROM tickets WHERE registration_id = ?1
			  ORDER BY CASE kind WHEN 'guest' THEN 0 ELSE 1 END`,
		)
		.bind(registrationId)
		.all<RegistrationStatus["tickets"][number]>();
	return results;
}

/** A paid Squad's five Tickets: the Squad Lead's first, then in form order (the order the five were inserted). */
async function squadTicketsOf(db: D1Database, squadId: string, leadId: string): Promise<RegistrationStatus["tickets"]> {
	const { results } = await db
		.prepare(
			`SELECT t.kind, t.name, t.code, t.phone, r.id = ?2 AS lead FROM tickets t JOIN registrations r ON r.id = t.registration_id
			  WHERE r.squad_id = ?1 AND r.status = 'paid'
			  ORDER BY r.id = ?2 DESC, r.rowid, CASE t.kind WHEN 'guest' THEN 0 ELSE 1 END`,
		)
		.bind(squadId, leadId)
		.all<RegistrationStatus["tickets"][number] & { lead: number }>();
	// Marked from the data, not the position: a cancelled member drops out of the list.
	return results.map(({ lead, ...t }) => (lead === 1 ? { ...t, squadLead: true as const } : t));
}
