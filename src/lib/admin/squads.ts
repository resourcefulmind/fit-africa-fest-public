import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import type { Sale } from "../sales/assisted-sale";
import { readSquadName, squadNameFreeSql } from "../squads/squad";

/** One of a Squad's five members, as the Admin Squads list shows them. */
export interface SquadMember {
	registrationId: string;
	name: string;
	status: Sale["status"];
	/** The Squad Lead, whose Registration carries the Squad's payment. */
	lead: boolean;
}

/** A Squad on the Admin Squads list (docs/specs/squads.md, Design > Admin). */
export interface SquadListEntry {
	id: string;
	name: string;
	channel: "online" | "assisted";
	/** When the Squad was paid, or null while none of its members is. */
	paidAt: number | null;
	/** True when this Squad is paid and another paid Squad has the same name in some case: a late payment, to rename. */
	nameShared: boolean;
	/** The Lead first, then the others in form order. */
	members: SquadMember[];
}

interface SquadRow {
	id: string;
	name: string;
	channel: "online" | "assisted";
	paidAt: number | null;
	nameShared: number;
}

/** True, as SQL, when Squad `q` has a paid member. */
const paid = (q: string) => `EXISTS (SELECT 1 FROM registrations WHERE squad_id = ${q}.id AND status = 'paid')`;

interface MemberRow {
	squadId: string;
	registrationId: string;
	name: string;
	status: Sale["status"];
	lead: number;
}

/** Every Squad, newest first, each with its five members. */
export async function listSquads(db: D1Database): Promise<SquadListEntry[]> {
	const [squads, members] = await db.batch<SquadRow | MemberRow>([
		db.prepare(
			`SELECT q.id, q.name, q.channel,
			        (SELECT MIN(paid_at) FROM registrations WHERE squad_id = q.id) AS paidAt,
			        ${paid("q")} AND EXISTS (SELECT 1 FROM squads o WHERE o.name_key = q.name_key AND o.id <> q.id AND ${paid("o")}) AS nameShared
			   FROM squads q
			  ORDER BY q.created_at DESC, q.rowid DESC`,
		),
		db.prepare(
			`SELECT r.squad_id AS squadId, r.id AS registrationId, r.guest_name AS name, r.status,
			        r.id IS q.lead_registration_id AS lead
			   FROM registrations r JOIN squads q ON q.id = r.squad_id
			  ORDER BY r.id IS NOT q.lead_registration_id, r.rowid`,
		),
	]);
	const bySquad = new Map<string, SquadMember[]>();
	for (const m of members.results as MemberRow[]) {
		const list = bySquad.get(m.squadId) ?? [];
		list.push({ registrationId: m.registrationId, name: m.name, status: m.status, lead: m.lead === 1 });
		bySquad.set(m.squadId, list);
	}
	return (squads.results as SquadRow[]).map((s) => ({ ...s, nameShared: s.nameShared === 1, members: bySquad.get(s.id) ?? [] }));
}

export type RenameSquadResult =
	/** `changed` is false when the name was already exactly this, so nothing was written or logged. */
	| { ok: true; changed: boolean }
	/** Not 1 to 30 letters. */
	| { ok: false; reason: "invalid" }
	/** Another Squad that is paid or still inside its 30 minutes has this name, in some case. */
	| { ok: false; reason: "name-taken" }
	| { ok: false; reason: "not-found" }
	/** Not an active Admin. */
	| { ok: false; reason: "forbidden" };

/**
 * Renames a Squad (for a rude name, or a name a late payment shares with
 * another Squad). Logged as `squad.renamed` against the Squad Lead's
 * Registration, with the old and new names. The new name must be free in
 * any case among the other Squads, checked in the UPDATE itself, so two
 * Renames, or a Rename and a new Squad, cannot both take one name.
 */
export async function renameSquad(
	db: D1Database,
	squadId: string,
	typed: string,
	admin: StaffMember,
	now: number,
): Promise<RenameSquadResult> {
	const name = readSquadName(typed);
	if (name === null) return { ok: false, reason: "invalid" };
	// Read only to say what changed in the log; the UPDATE decides.
	const from = await db.prepare("SELECT name FROM squads WHERE id = ?1").bind(squadId).first<string>("name");

	const [update] = await db.batch([
		db
			.prepare(
				`UPDATE squads SET name = ?2, name_key = ?3
				  WHERE id = ?1 AND name IS NOT ?2 AND ${squadNameFreeSql("?3", "?4", "?1")}
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?5 AND role = 'admin' AND active = 1)`,
			)
			.bind(squadId, name.squadName, name.nameKey, now, admin.id),
		auditAfter(db, {
			by: admin.id,
			action: "squad.renamed",
			subject: "registration",
			subjectId: { sql: "(SELECT lead_registration_id FROM squads WHERE id = ?)", params: [squadId] },
			detail: { from, to: name.squadName },
			now,
		}),
	]);
	if (update.meta.changes === 1) return { ok: true, changed: true };

	// Refused: say why, from a read after the refusal.
	const row = await db
		.prepare(
			`SELECT EXISTS (SELECT 1 FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1) AS isAdmin,
			        EXISTS (SELECT 1 FROM squads WHERE id = ?2) AS found,
			        EXISTS (SELECT 1 FROM squads WHERE id = ?2 AND name = ?3) AS unchanged`,
		)
		.bind(admin.id, squadId, name.squadName)
		.first<{ isAdmin: number; found: number; unchanged: number }>();
	if (!row?.isAdmin) return { ok: false, reason: "forbidden" };
	if (!row.found) return { ok: false, reason: "not-found" };
	if (row.unchanged) return { ok: true, changed: false };
	return { ok: false, reason: "name-taken" };
}

/** The Squad a Registration belongs to, for its Admin guest page; null outside one. */
export async function squadOf(db: D1Database, registrationId: string): Promise<{ id: string; name: string; lead: boolean } | null> {
	const row = await db
		.prepare(
			`SELECT q.id, q.name, q.lead_registration_id IS r.id AS lead
			   FROM registrations r JOIN squads q ON q.id = r.squad_id
			  WHERE r.id = ?1`,
		)
		.bind(registrationId)
		.first<{ id: string; name: string; lead: number }>();
	return row && { id: row.id, name: row.name, lead: row.lead === 1 };
}
