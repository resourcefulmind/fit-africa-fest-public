/**
 * The Door list (spec: Design > Door, Decisions > Door data on phones): every
 * Ticket of a paid or cancelled Registration and every Sweat Pass, with only
 * what the gate needs. Door phones keep it in IndexedDB, so it carries the
 * phone's last 4 digits and never a full number or an email.
 */
import { UPGRADED_TICKET_SQL } from "../sweat/passes";
import type { DoorEntry } from "./rules";

const ENTRIES_SQL = `
	SELECT t.code, t.name, t.kind, substr(t.phone, -4) AS last4, 0 AS minor,
	       CASE r.status WHEN 'cancelled' THEN 'cancelled' ELSE 'ok' END AS status
	  FROM tickets t JOIN registrations r ON r.id = t.registration_id
	 WHERE r.status IN ('paid', 'cancelled') AND t.code BETWEEN ?1 AND ?2
	UNION ALL
	SELECT sp.code, sp.name, 'sweat', substr(sp.phone, -4), sp.for_minor,
	       CASE WHEN ${UPGRADED_TICKET_SQL} IS NULL THEN 'ok' ELSE 'upgraded' END
	  FROM sweat_passes sp
	 WHERE sp.code BETWEEN ?1 AND ?2`;

type Row = Omit<DoorEntry, "minor"> & { minor: number };

const entry = (row: Row): DoorEntry => ({ ...row, minor: row.minor === 1 });

/** The whole Door list, downloaded when the Door app opens and every few minutes after. */
export async function doorList(db: D1Database): Promise<DoorEntry[]> {
	const { results } = await db.prepare(ENTRIES_SQL).bind("", "Z".repeat(26)).all<Row>();
	return results.map(entry);
}

/**
 * The entries whose code starts with `prefix` (a scanned code, or the 8
 * characters typed from under the QR), at most two so a caller can tell one
 * match from several. Reads by the code indexes, so a Door phone can ask about
 * a walk-in who signed up a minute ago without downloading the list again.
 */
export async function doorEntries(db: D1Database, prefix: string): Promise<DoorEntry[]> {
	if (!/^[A-Z2-7]{8,26}$/.test(prefix)) return [];
	// "Z" sorts after every base32 character, so this range is exactly the codes starting with `prefix`.
	const { results } = await db
		.prepare(`${ENTRIES_SQL} LIMIT 2`)
		.bind(prefix, prefix.padEnd(26, "Z"))
		.all<Row>();
	return results.map(entry);
}
