import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { roomsOpenSql, roomsTakenSql } from "./rooms";

/**
 * Admin changes to a paid Registration's Accommodation, allowed until the
 * Room Cut-off. Every write checks the caller, the Registration and the
 * Room Cut-off in its own WHERE, so a refused change writes nothing, and is
 * logged in the same batch. Neither changes `amount_due`: there are no
 * refunds, and a room an Admin adds here is not charged to anyone. A room
 * paid for later (by Paystack link or a Rep, #11) attaches through
 * `roomAttachableSql` inside its own payment batch.
 */

export type RoomChangeRefusal = "forbidden" | "not-found" | "closed" | "has-room" | "no-room" | "rooms-sold-out";

export type RoomChangeResult = { ok: true } | { ok: false; reason: RoomChangeRefusal };

const ADMIN = `EXISTS (SELECT 1 FROM staff WHERE id = ?3 AND role = 'admin' AND active = 1)`;

/**
 * The WHERE, on `registrations` with `id` parameter `id`, that is true while
 * a room can be attached to that Registration at `now`: it is paid, has no
 * room yet, rooms are open (price, block, before the Room Cut-off) and one
 * is free in the Room Block. The hook for adding a room later (#11): put it
 * in the UPDATE that sets `has_room = 1` in the verified-payment batch.
 */
export function roomAttachableSql(id: string, now: string): string {
	// A Committee Guest gets no room (ADR 0008): their Registration is in no Rep's balance.
	return `status = 'paid' AND has_room = 0 AND committee_issue_id IS NULL
	    AND EXISTS (SELECT 1 FROM settings s WHERE s.id = 1 AND ${roomsOpenSql("s", now)}
	                AND ${roomsTakenSql(now, id)} + 1 <= s.room_block)`;
}

/** Adds a room to a paid Registration that has none, if one is free in the Room Block. */
export async function addRoom(db: D1Database, registrationId: string, admin: StaffMember, now: number): Promise<RoomChangeResult> {
	const [update] = await db.batch([
		db
			.prepare(`UPDATE registrations SET has_room = 1 WHERE id = ?2 AND ${roomAttachableSql("?2", "?1")} AND ${ADMIN}`)
			.bind(now, registrationId, admin.id),
		auditAfter(db, { by: admin.id, action: "room.added", subject: "registration", subjectId: registrationId, now }),
	]);
	if (update.meta.changes === 1) return { ok: true };
	return { ok: false, reason: await refusal(db, registrationId, admin, now, true) };
}

/** Takes the room off a paid Registration and gives it back to the Room Block. Nothing is refunded. */
export async function removeRoom(db: D1Database, registrationId: string, admin: StaffMember, now: number): Promise<RoomChangeResult> {
	const [update] = await db.batch([
		db
			.prepare(
				`UPDATE registrations SET has_room = 0
				  WHERE id = ?2 AND status = 'paid' AND has_room = 1 AND ${ADMIN}
				    AND COALESCE(?1 < (SELECT room_cutoff_at FROM settings WHERE id = 1), 1)`,
			)
			.bind(now, registrationId, admin.id),
		auditAfter(db, { by: admin.id, action: "room.removed", subject: "registration", subjectId: registrationId, now }),
	]);
	if (update.meta.changes === 1) return { ok: true };
	return { ok: false, reason: await refusal(db, registrationId, admin, now, false) };
}

/** Why a room change wrote nothing, read after the refusal. Display only: the writes decide. */
async function refusal(
	db: D1Database,
	registrationId: string,
	admin: StaffMember,
	now: number,
	adding: boolean,
): Promise<RoomChangeRefusal> {
	const row = await db
		.prepare(
			`SELECT EXISTS (SELECT 1 FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1) AS isAdmin,
			        r.id IS NOT NULL AS found, COALESCE(r.has_room, 0) AS hasRoom,
			        ${roomsOpenSql("s", "?3")} AS open,
			        COALESCE(?3 < s.room_cutoff_at, 1) AS beforeCutoff
			   FROM settings s LEFT JOIN registrations r ON r.id = ?2 AND r.status = 'paid'
			  WHERE s.id = 1`,
		)
		.bind(admin.id, registrationId, now)
		.first<{ isAdmin: number; found: number; hasRoom: number; open: number; beforeCutoff: number }>();
	if (!row?.isAdmin) return "forbidden";
	if (!row.found) return "not-found";
	if (!adding) return row.beforeCutoff ? "no-room" : "closed";
	if (row.hasRoom) return "has-room";
	return row.open ? "rooms-sold-out" : "closed";
}
