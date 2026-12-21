/**
 * What every content list (Sponsors, Programme items, FAQ entries) shares:
 * the result of an edit, field checks, and ordering by `position`.
 */

export type ContentTable = "sponsors" | "programme_items" | "faqs";

export type ContentChange =
	| { ok: true; id: number }
	| { ok: false; reason: "invalid"; field: string }
	| { ok: false; reason: "not-found" };

export type Direction = "up" | "down";

/** Trimmed text of 1 to `max` characters (0 to `max` when optional), or an invalid result naming `field`. */
export function text(
	value: string | null | undefined,
	field: string,
	max: number,
	optional = false,
): { ok: true; value: string | null } | { ok: false; reason: "invalid"; field: string } {
	const trimmed = (value ?? "").trim();
	if (trimmed.length > max || (!optional && trimmed.length === 0)) return { ok: false, reason: "invalid", field };
	return { ok: true, value: trimmed.length === 0 ? null : trimmed };
}

/** The position after the last one, for an INSERT ... SELECT so adding takes one statement. */
export const NEXT_POSITION = (table: ContentTable) => `(SELECT COALESCE(MAX(position), 0) + 1 FROM ${table})`;

export function changed(result: D1Result, id: number): ContentChange {
	return result.meta.changes > 0 ? { ok: true, id } : { ok: false, reason: "not-found" };
}

/** Swaps an entry with its neighbour above or below; at either end nothing changes. */
export async function move(db: D1Database, table: ContentTable, id: number, direction: Direction): Promise<ContentChange> {
	const current = await db.prepare(`SELECT position FROM ${table} WHERE id = ?1`).bind(id).first<{ position: number }>();
	if (current === null) return { ok: false, reason: "not-found" };

	const neighbour = await db
		.prepare(
			direction === "up"
				? `SELECT id, position FROM ${table} WHERE position < ?1 ORDER BY position DESC, id DESC LIMIT 1`
				: `SELECT id, position FROM ${table} WHERE position > ?1 ORDER BY position ASC, id ASC LIMIT 1`,
		)
		.bind(current.position)
		.first<{ id: number; position: number }>();
	if (neighbour === null) return { ok: true, id };

	await db.batch([
		db.prepare(`UPDATE ${table} SET position = ?1 WHERE id = ?2`).bind(neighbour.position, id),
		db.prepare(`UPDATE ${table} SET position = ?1 WHERE id = ?2`).bind(current.position, neighbour.id),
	]);
	return { ok: true, id };
}
