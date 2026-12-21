import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { lagosDateTimeValue, lagosDayEnd, lagosLastDay, parseLagosDateTime } from "../lagos-time";
import { parseNaira } from "../money";
import { placesTakenSql } from "../sales/places";
import { getSettings, type Settings } from "../settings";

/** The Admin settings form as typed: naira, a whole number, and Lagos dates and times. */
export interface SettingsForm {
	/** Naira, e.g. "50,000". */
	price: string;
	capacity: string;
	/** The Change Deadline as its last day, `YYYY-MM-DD`; changes stay open until 23:59 WAT that day. */
	lastChangeDay: string;
	/** When sales open, Lagos time, `YYYY-MM-DDTHH:MM`. */
	salesOpen: string;
}

export type SettingField = keyof SettingsForm;

export type SaveSettingsResult =
	/** `changed` lists the settings this save changed, in form order (empty when none did). */
	| { ok: true; changed: SettingField[] }
	| { ok: false; reason: "invalid"; fields: SettingField[] }
	/** A Registration is paid, so the price is frozen; nothing in this save was written. */
	| { ok: false; reason: "price-frozen" }
	/** Five Tickets at this price would cost less than a Squad (docs/specs/squads.md); nothing was written. */
	| { ok: false; reason: "below-squad-share" }
	| { ok: false; reason: "capacity-below-taken"; placesTaken: number }
	| { ok: false; reason: "forbidden" };

/** The stored settings as the form shows them. */
export function settingsForm(settings: Settings): SettingsForm {
	return {
		price: String(settings.priceKobo / 100),
		capacity: String(settings.capacity),
		lastChangeDay: lagosLastDay(settings.changeDeadlineAt),
		salesOpen: lagosDateTimeValue(settings.salesOpenAt),
	};
}

// Each form field, its column, how it reads from the stored settings, and
// how a change shows in the audit log (money as `...Kobo`, times as Lagos time).
const COLUMNS = {
	price: {
		column: "price_kobo",
		stored: (s: Settings) => s.priceKobo,
		detail: (from: number, to: number) => ({ fromKobo: from, toKobo: to }),
	},
	capacity: {
		column: "capacity",
		stored: (s: Settings) => s.capacity,
		detail: (from: number, to: number) => ({ from, to }),
	},
	lastChangeDay: {
		column: "change_deadline_at",
		stored: (s: Settings) => s.changeDeadlineAt,
		detail: (from: number, to: number) => ({ lastDayFrom: lagosLastDay(from), lastDayTo: lagosLastDay(to) }),
	},
	salesOpen: {
		column: "sales_open_at",
		stored: (s: Settings) => s.salesOpenAt,
		detail: (from: number, to: number) => ({ from: lagosDateTimeValue(from), to: lagosDateTimeValue(to) }),
	},
} as const satisfies Record<SettingField, unknown>;

/**
 * Saves the settings form, all of it or none of it, in one UPDATE whose
 * WHERE decides in the same statement that the saver is an active Admin, that
 * the price is unchanged or not yet frozen, that five Tickets still cost at
 * least the Squad price, and that the capacity is not below the Places
 * already taken. Each changed setting is logged in the same
 * batch.
 */
export async function saveSettings(
	db: D1Database,
	form: SettingsForm,
	admin: StaffMember,
	now: number,
): Promise<SaveSettingsResult> {
	const priceKobo = parseNaira(form.price);
	const capacity = /^\d{1,6}$/.test(form.capacity.trim()) ? Number(form.capacity.trim()) : null;
	const values: Record<SettingField, number | null> = {
		price: priceKobo !== null && priceKobo > 0 ? priceKobo : null,
		capacity: capacity !== null && capacity > 0 ? capacity : null,
		lastChangeDay: lagosDayEnd(form.lastChangeDay),
		salesOpen: parseLagosDateTime(form.salesOpen),
	};
	const fields = (Object.keys(COLUMNS) as SettingField[]).filter((field) => values[field] === null);
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };
	const next = values as Record<SettingField, number>;

	// Read only to say what changed in the log; the UPDATE's WHERE makes every decision.
	const before = await getSettings(db);
	const changed = (Object.keys(COLUMNS) as SettingField[]).filter(
		(field) => COLUMNS[field].stored(before) !== next[field],
	);

	const [update] = await db.batch([
		db
			.prepare(
				`UPDATE settings
				    SET price_kobo = ?1, capacity = ?2, change_deadline_at = ?3, sales_open_at = ?4
				  WHERE id = 1
				    AND (price_kobo = ?1 OR price_frozen = 0)
				    AND 5 * ?1 >= squad_price_kobo
				    AND ?2 >= ${placesTakenSql("?5")}
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?6 AND role = 'admin' AND active = 1)`,
			)
			.bind(next.price, next.capacity, next.lastChangeDay, next.salesOpen, now, admin.id),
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
	const [isAdmin, state] = await db.batch<{ ok?: number; frozen?: number; price?: number; squadPrice?: number; taken?: number }>([
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
		db
			.prepare(
				`SELECT price_frozen AS frozen, price_kobo AS price, squad_price_kobo AS squadPrice, ${placesTakenSql("?1")} AS taken
				   FROM settings WHERE id = 1`,
			)
			.bind(now),
	]);
	if (isAdmin.results.length === 0) return { ok: false, reason: "forbidden" };
	const row = state.results[0];
	if (row?.frozen === 1 && row.price !== next.price) return { ok: false, reason: "price-frozen" };
	if (row?.squadPrice !== undefined && 5 * next.price < row.squadPrice) return { ok: false, reason: "below-squad-share" };
	return { ok: false, reason: "capacity-below-taken", placesTaken: row?.taken ?? 0 };
}
