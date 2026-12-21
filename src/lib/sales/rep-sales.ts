import type { PaymentMethod } from "./assisted-sale";

/** One line of a Rep's own sales list: one Guest, or one whole Squad. */
export interface RepSale {
	/** The Guest's Registration, or for a Squad its Lead's. */
	registrationId: string;
	/** The Guest, or for a Squad its Lead. */
	guestName: string;
	/** What the Rep collected: for a Squad, all five, with any room added to a member later. */
	amountKobo: number;
	payment: PaymentMethod;
	paidAt: number;
	/** An Admin cancelled it for a refund (every member, for a Squad): it still counts in what the Rep owes. */
	cancelled: boolean;
	/** The Squad sold, and how many of its members an Admin cancelled, or null for one Guest. */
	squad: { id: string; name: string; cancelled: number } | null;
}

/**
 * The paid Assisted Sales `repId` made, and any an Admin later cancelled,
 * newest first, a Squad's five as one line. Callers pass the signed-in staff
 * member's own id: a Rep never sees another Rep's sales.
 */
export async function repSales(db: D1Database, repId: number): Promise<RepSale[]> {
	const { results } = await db
		.prepare(
			`SELECT l.id AS registrationId, l.guest_name AS guestName, SUM(r.amount_due) AS amountKobo,
			        l.payment_method AS payment, l.paid_at AS paidAt, MIN(r.status = 'cancelled') AS cancelled,
			        SUM(r.status = 'cancelled') AS cancelledMembers,
			        q.id AS squadId, q.name AS squadName
			   FROM registrations r
			   LEFT JOIN squads q ON q.id = r.squad_id
			   JOIN registrations l ON l.id = COALESCE(q.lead_registration_id, r.id)
			  WHERE r.rep_id = ?1 AND r.channel = 'assisted' AND r.committee_issue_id IS NULL AND r.status IN ('paid', 'cancelled')
			  GROUP BY l.id
			  ORDER BY l.paid_at DESC, l.created_at DESC`,
		)
		.bind(repId)
		.all<Omit<RepSale, "cancelled" | "squad"> & { cancelled: number; cancelledMembers: number; squadId: string | null; squadName: string | null }>();
	return results.map(({ squadId, squadName, cancelledMembers, ...sale }) => ({
		...sale,
		cancelled: sale.cancelled === 1,
		squad: squadId === null || squadName === null ? null : { id: squadId, name: squadName, cancelled: cancelledMembers },
	}));
}
