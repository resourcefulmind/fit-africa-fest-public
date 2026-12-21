import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { lagosDateTimeValue, parseLagosDateTime } from "../lagos-time";
import { parseNaira } from "../money";
import { getSettings, type Settings } from "../settings";

/** The Admin's Squad settings as typed: naira, the switch, and a Lagos date and time (docs/specs/squads.md). */
export interface SquadSettingsForm {
	/** Naira, e.g. "200,000". */
	squadPrice: string;
	squadsOn: boolean;
	/** When Squads come off sale, Lagos time, `YYYY-MM-DDTHH:MM`. */
	squadsEnd: string;
}

export type SquadSettingField = keyof SquadSettingsForm;

/** The fields a typo can make invalid: everything but the switch. */
export type SquadTextField = Exclude<SquadSettingField, "squadsOn">;

export type SaveSquadSettingsResult =
	/** `changed` lists the settings this save changed, in form order (empty when none did). */
	| { ok: true; changed: SquadSettingField[] }
	| { ok: false; reason: "invalid"; fields: SquadTextField[] }
	/** A Squad is paid, so the Squad price is fixed; nothing in this save was written. */
	| { ok: false; reason: "squad-price-frozen" }
	| { ok: false; reason: "forbidden" };

/** The stored Squad settings as the form shows them. */
export function squadSettingsForm(settings: Settings): SquadSettingsForm {
	return {
		squadPrice: String(settings.squadPriceKobo / 100),
		squadsOn: settings.squadsOn,
		squadsEnd: lagosDateTimeValue(settings.squadsEndAt),
	};
}

// Each form field, its column, how it reads from the stored settings, and how
// a change shows in the audit log (money as `...Kobo`, times as Lagos time).
const COLUMNS = {
	squadPrice: {
		column: "squad_price_kobo",
		stored: (s: Settings): number | boolean => s.squadPriceKobo,
		detail: (from: number | boolean, to: number | boolean) => ({ fromKobo: from, toKobo: to }),
	},
	squadsOn: {
		column: "squads_on",
		stored: (s: Settings): number | boolean => s.squadsOn,
		detail: (from: number | boolean, to: number | boolean) => ({ from, to }),
	},
	squadsEnd: {
		column: "squads_end_at",
		stored: (s: Settings): number | boolean => s.squadsEndAt,
		detail: (from: number | boolean, to: number | boolean) => ({
			from: lagosDateTimeValue(Number(from)),
			to: lagosDateTimeValue(Number(to)),
		}),
	},
} as const satisfies Record<SquadSettingField, unknown>;

/**
 * Saves the Squad settings, all of them or none, in one UPDATE whose WHERE
 * decides in the same statement that the saver is an active Admin, that the
 * Squad price is unchanged or not yet frozen, and that it is at most five
 * Tickets at today's Ticket price. The price must be whole naira divisible by
 * 5, so a Squad share is whole naira; the database holds the same rules.
 * Each changed setting is logged in the same batch.
 */
export async function saveSquadSettings(
	db: D1Database,
	form: SquadSettingsForm,
	admin: StaffMember,
	now: number,
): Promise<SaveSquadSettingsResult> {
	const kobo = parseNaira(form.squadPrice);
	const price = kobo !== null && kobo > 0 && kobo % 500 === 0 ? kobo : null;
	const end = parseLagosDateTime(form.squadsEnd);
	const fields: SquadTextField[] = [];
	if (price === null) fields.push("squadPrice");
	if (end === null) fields.push("squadsEnd");
	if (price === null || end === null) return { ok: false, reason: "invalid", fields };
	const next: Record<SquadSettingField, number | boolean> = { squadPrice: price, squadsOn: form.squadsOn, squadsEnd: end };

	// Read only to say what changed in the log; the UPDATE's WHERE makes every decision.
	const before = await getSettings(db);
	const changed = (Object.keys(COLUMNS) as SquadSettingField[]).filter((field) => COLUMNS[field].stored(before) !== next[field]);

	const [update] = await db.batch([
		db
			.prepare(
				`UPDATE settings
				    SET squad_price_kobo = ?1, squads_on = ?2, squads_end_at = ?3
				  WHERE id = 1
				    AND (squad_price_kobo = ?1 OR squad_price_frozen = 0)
				    AND ?1 <= 5 * price_kobo
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?4 AND role = 'admin' AND active = 1)`,
			)
			.bind(price, form.squadsOn ? 1 : 0, end, admin.id),
		// Each entry is written only if the statement before it wrote, so a refused save logs nothing.
		...changed.map((field) =>
			auditAfter(db, {
				by: admin.id,
				action: "settings.changed",
				subject: "setting",
				subjectId: COLUMNS[field].column,
				detail: COLUMNS[field].detail(COLUMNS[field].stored(before), next[field]),
				now,
			}),
		),
	]);
	if (update.meta.changes === 1) return { ok: true, changed };

	// Refused: say why, from a read after the refusal.
	const [isAdmin, state] = await db.batch<{ ok?: number; frozen?: number; squadPrice?: number; price?: number }>([
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
		db.prepare(`SELECT squad_price_frozen AS frozen, squad_price_kobo AS squadPrice, price_kobo AS price FROM settings WHERE id = 1`),
	]);
	if (isAdmin.results.length === 0) return { ok: false, reason: "forbidden" };
	const row = state.results[0];
	if (row?.frozen === 1 && row.squadPrice !== price) return { ok: false, reason: "squad-price-frozen" };
	if (row?.price !== undefined && price > 5 * row.price) return { ok: false, reason: "invalid", fields: ["squadPrice"] };
	throw new Error("saveSquadSettings: the UPDATE wrote nothing for a reason it does not know");
}

/**
 * Fixes the Squad price once a Squad is paid, as `freezePriceAfterPaid` fixes
 * the Ticket price: for the batch that pays the Squad, after the statement
 * that marks it paid. `leadRegistrationId` is any paid member's Registration.
 */
export function freezeSquadPriceAfterPaid(
	db: D1Database,
	leadRegistrationId: string,
	by: number | null,
	now: number,
): D1PreparedStatement[] {
	return [
		db
			.prepare(
				`UPDATE settings SET squad_price_frozen = 1
				  WHERE id = 1 AND squad_price_frozen = 0
				    AND EXISTS (SELECT 1 FROM registrations WHERE id = ?1 AND status = 'paid' AND squad_id IS NOT NULL)`,
			)
			.bind(leadRegistrationId),
		auditAfter(db, { by, action: "settings.squad_price_frozen", subject: "setting", subjectId: "squad_price_kobo", now }),
	];
}
