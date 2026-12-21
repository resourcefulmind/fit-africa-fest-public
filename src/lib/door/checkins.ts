/**
 * Check-ins on the server (#19; spec: Design > Door). A Door phone with
 * signal claims each Check-in before it shows green, so a Ticket already
 * admitted at another gate is refused there and then; Check-ins made with no
 * signal sync later, and the server keeps the earliest per code and half of
 * the day, logging any other phone's as a conflict for Admins.
 */
import type { StaffMember } from "../auth/roles";
import { doorEntries } from "./list";
import { decide, type CheckInRecord, type DoorEntry, type Part } from "./rules";

/** What a claim tells the phone: the code's entry now, and the Check-in that counts. */
export interface ClaimResult {
	entry: DoorEntry | null;
	/** When the Check-in that counts was made, or null when there is none. */
	at: number | null;
	/** True when this phone's claim is the Check-in that counts. */
	mine: boolean;
}

/**
 * Claims one Check-in for `device`: recorded only when the Door's rules admit
 * the code as the server reads it now (not cancelled, not upgraded, not
 * already checked in on another phone). A refusal is not a conflict, since
 * the phone shows red and nobody comes in.
 */
export async function claimCheckIn(db: D1Database, staff: StaffMember, device: string, claim: CheckInRecord, now: number): Promise<ClaimResult> {
	const entry = (await doorEntries(db, claim.code)).find((e) => e.code === claim.code) ?? null;
	const kept = await keptCheckIn(db, claim.part, claim.code);
	if (kept !== null) return { entry, at: kept.at, mine: kept.device === device };
	if (!decide(entry ?? undefined, claim.part, null).admit) return { entry, at: null, mine: false };

	await db
		.prepare(`INSERT INTO checkins (part, code, scanned_at, device_id, staff_id, synced_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT DO NOTHING`)
		.bind(claim.part, claim.code, claim.at, device, staff.id, now)
		.run();
	// Another phone may have claimed it between the read and the write.
	const after = await keptCheckIn(db, claim.part, claim.code);
	return { entry, at: after?.at ?? null, mine: after?.device === device };
}

async function keptCheckIn(db: D1Database, part: Part, code: string): Promise<{ at: number; device: string } | null> {
	return db.prepare(`SELECT scanned_at AS at, device_id AS device FROM checkins WHERE part = ?1 AND code = ?2`).bind(part, code).first();
}

/** The most Check-ins one sync carries; the phone sends the rest next time. */
export const SYNC_BATCH = 200;

// A code the Door could have admitted to that half: any Ticket, and a Sweat
// Pass only to The Sweat. The phone admitted it already, perhaps from a list a
// few minutes old, so its status now does not undo the Check-in.
const KNOWN_CODE = `(EXISTS (SELECT 1 FROM tickets WHERE code = j.code) OR (j.part = 'sweat' AND EXISTS (SELECT 1 FROM sweat_passes WHERE code = j.code)))`;

const ROWS = `SELECT value ->> 'part' AS part, value ->> 'code' AS code, value ->> 'at' AS at FROM json_each(?1)`;

/**
 * Records the Check-ins a phone made, in two statements however many there
 * are: first, where another phone already has one for the same code and half
 * of the day, the later of the two goes to `checkin_conflicts`; then each
 * Check-in is kept unless an earlier one is. Sending the same Check-in again
 * changes nothing.
 */
export async function syncCheckIns(db: D1Database, staff: StaffMember, device: string, checkIns: CheckInRecord[], now: number): Promise<void> {
	if (checkIns.length === 0) return;
	const rows = JSON.stringify(checkIns.slice(0, SYNC_BATCH));
	await db.batch([
		db
			.prepare(
				`INSERT INTO checkin_conflicts (part, code, scanned_at, device_id, staff_id, synced_at)
				 SELECT k.part, k.code,
				        CASE WHEN j.at < k.scanned_at THEN k.scanned_at ELSE j.at END,
				        CASE WHEN j.at < k.scanned_at THEN k.device_id ELSE ?2 END,
				        CASE WHEN j.at < k.scanned_at THEN k.staff_id ELSE ?3 END,
				        ?4
				   FROM (${ROWS}) j JOIN checkins k ON k.part = j.part AND k.code = j.code
				  WHERE k.device_id <> ?2
				 ON CONFLICT DO NOTHING`,
			)
			.bind(rows, device, staff.id, now),
		db
			.prepare(
				`INSERT INTO checkins (part, code, scanned_at, device_id, staff_id, synced_at)
				 SELECT j.part, j.code, j.at, ?2, ?3, ?4 FROM (${ROWS}) j WHERE ${KNOWN_CODE}
				 ON CONFLICT (part, code) DO UPDATE SET
				   scanned_at = excluded.scanned_at, device_id = excluded.device_id, staff_id = excluded.staff_id, synced_at = excluded.synced_at
				 WHERE excluded.scanned_at < checkins.scanned_at`,
			)
			.bind(rows, device, staff.id, now),
	]);
}

/** A Check-in the server keeps, as the Door list carries it to every phone. */
export interface KnownCheckIn {
	part: Part;
	code: string;
	at: number;
	device: string;
}

/** Every Check-in that counts, so a phone that goes offline still refuses a Ticket admitted at another gate. */
export async function knownCheckIns(db: D1Database): Promise<KnownCheckIn[]> {
	const { results } = await db.prepare(`SELECT part, code, scanned_at AS at, device_id AS device FROM checkins`).all<KnownCheckIn>();
	return results;
}

/** The Admin dashboard's Door line: Check-ins per half of the day, and conflicts. */
export const CHECKIN_COUNTS_SQL = `SELECT COALESCE(SUM(part = 'sweat'), 0) AS sweat, COALESCE(SUM(part = 'rave'), 0) AS rave,
	(SELECT COUNT(*) FROM checkin_conflicts) AS conflicts FROM checkins`;

export interface CheckInCounts {
	sweat: number;
	rave: number;
	conflicts: number;
}

/** One conflict as the Admin Door page shows it: who, which half, and both Check-ins. */
export interface DoorConflict {
	name: string | null;
	kind: "guest" | "plus_one" | "sweat" | null;
	part: Part;
	kept: { at: number; staff: string };
	other: { at: number; staff: string };
}

/** Every conflict, newest first. */
export async function doorConflicts(db: D1Database): Promise<DoorConflict[]> {
	const { results } = await db
		.prepare(
			`SELECT c.part, COALESCE(t.name, sp.name) AS name, COALESCE(t.kind, CASE WHEN sp.code IS NOT NULL THEN 'sweat' END) AS kind,
			        k.scanned_at AS keptAt, ks.name AS keptStaff, c.scanned_at AS otherAt, cs.name AS otherStaff
			   FROM checkin_conflicts c
			   JOIN checkins k ON k.part = c.part AND k.code = c.code
			   JOIN staff ks ON ks.id = k.staff_id
			   JOIN staff cs ON cs.id = c.staff_id
			   LEFT JOIN tickets t ON t.code = c.code
			   LEFT JOIN sweat_passes sp ON sp.code = c.code
			  ORDER BY c.synced_at DESC, c.id DESC`,
		)
		.all<{ part: Part; name: string | null; kind: DoorConflict["kind"]; keptAt: number; keptStaff: string; otherAt: number; otherStaff: string }>();
	return results.map((r) => ({ name: r.name, kind: r.kind, part: r.part, kept: { at: r.keptAt, staff: r.keptStaff }, other: { at: r.otherAt, staff: r.otherStaff } }));
}
