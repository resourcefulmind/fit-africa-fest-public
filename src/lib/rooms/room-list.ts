import { csvCell, sheetPhone } from "../admin/guest-list";

/** The one night of Accommodation (spec: Decisions > Accommodation). */
export const ROOM_NIGHT = "Saturday 5 December 2026";

const HEADER = ["Guest", "Guest phone", "Plus-One", "Night of", "Nights"];

/**
 * The room list for the hotel as CSV: one row per paid Registration with a
 * room, by Guest name, with the Guest's phone and the Plus-One's name. Same
 * format and formula-injection guard as the guest list (byte-order mark,
 * CRLF, every cell through `csvCell`). No emails or Ticket codes: the hotel
 * needs only who is staying.
 */
export async function roomListCsv(db: D1Database): Promise<string> {
	const { results } = await db
		.prepare(
			`SELECT r.guest_name AS guest, r.guest_phone AS phone, p.name AS plusOne
			   FROM registrations r
			   LEFT JOIN tickets p ON p.registration_id = r.id AND p.kind = 'plus_one'
			  WHERE r.status = 'paid' AND r.has_room = 1
			  ORDER BY lower(r.guest_name), r.id`,
		)
		.all<{ guest: string; phone: string; plusOne: string | null }>();
	const rows = results.map((r) => [r.guest, sheetPhone(r.phone), r.plusOne ?? "", ROOM_NIGHT, "1"]);
	return `﻿${[HEADER, ...rows].map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
