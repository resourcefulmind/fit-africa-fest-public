import { auditAfter } from "../audit";
import type { StaffMember } from "../auth/roles";
import { lagosDayEnd, lagosLastDay } from "../lagos-time";
import { parseNaira } from "../money";
import { getSettings, type Settings } from "../settings";
import { roomsTakenSql } from "./rooms";

/**
 * The Admin's Accommodation settings as typed. Each may be left blank while
 * the hotel has not confirmed it; with no room price or no rooms in the
 * block, rooms are not offered.
 */
export interface RoomSettingsForm {
	/** Naira, e.g. "50,000", or blank. */
	roomPrice: string;
	/** Rooms in the Room Block, a whole number, or blank. */
	roomBlock: string;
	/** The last day a room can be added or changed, `YYYY-MM-DD` in Lagos, or blank. */
	lastRoomDay: string;
}

export type RoomSettingField = keyof RoomSettingsForm;

export type SaveRoomSettingsResult =
	/** `changed` lists the settings this save changed, in form order. */
	| { ok: true; changed: RoomSettingField[] }
	| { ok: false; reason: "invalid"; fields: RoomSettingField[] }
	/** The Room Block would be smaller than the rooms already paid for or held. */
	| { ok: false; reason: "rooms-below-taken"; roomsTaken: number }
	| { ok: false; reason: "forbidden" };

/** The stored Accommodation settings as the form shows them (blank while unknown). */
export function roomSettingsForm(settings: Settings): RoomSettingsForm {
	return {
		roomPrice: settings.roomPriceKobo === null ? "" : String(settings.roomPriceKobo / 100),
		roomBlock: settings.roomBlock === null ? "" : String(settings.roomBlock),
		lastRoomDay: settings.roomCutoffAt === null ? "" : lagosLastDay(settings.roomCutoffAt),
	};
}

const COLUMNS = {
	roomPrice: {
		column: "room_price_kobo",
		stored: (s: Settings) => s.roomPriceKobo,
		detail: (from: number | null, to: number | null) => ({ fromKobo: from, toKobo: to }),
	},
	roomBlock: {
		column: "room_block",
		stored: (s: Settings) => s.roomBlock,
		detail: (from: number | null, to: number | null) => ({ from, to }),
	},
	lastRoomDay: {
		column: "room_cutoff_at",
		stored: (s: Settings) => s.roomCutoffAt,
		detail: (from: number | null, to: number | null) => ({
			lastDayFrom: from === null ? null : lagosLastDay(from),
			lastDayTo: to === null ? null : lagosLastDay(to),
		}),
	},
} as const satisfies Record<RoomSettingField, unknown>;

const FIELDS = Object.keys(COLUMNS) as RoomSettingField[];

/** A typed value: null for blank, undefined when it cannot be read. */
function read(form: RoomSettingsForm): Record<RoomSettingField, number | null | undefined> {
	const price = form.roomPrice.trim();
	const block = form.roomBlock.trim();
	const day = form.lastRoomDay.trim();
	const kobo = price === "" ? null : parseNaira(price);
	return {
		roomPrice: price === "" ? null : kobo !== null && kobo > 0 ? kobo : undefined,
		roomBlock: block === "" ? null : /^\d{1,5}$/.test(block) ? Number(block) : undefined,
		lastRoomDay: day === "" ? null : (lagosDayEnd(day) ?? undefined),
	};
}

/**
 * Saves the room price, Room Block and Room Cut-off together, in one UPDATE
 * whose WHERE checks that the saver is an active Admin and that the Room
 * Block still holds every room paid for or held. The Room Cut-off is stored
 * as the first instant rooms are closed (midnight in Lagos after the last
 * day), the same convention as the Change Deadline. Each changed setting is
 * logged in the same batch.
 */
export async function saveRoomSettings(
	db: D1Database,
	form: RoomSettingsForm,
	admin: StaffMember,
	now: number,
): Promise<SaveRoomSettingsResult> {
	const values = read(form);
	const fields = FIELDS.filter((field) => values[field] === undefined);
	if (fields.length > 0) return { ok: false, reason: "invalid", fields };
	const next = values as Record<RoomSettingField, number | null>;

	// Read only to say what changed in the log; the UPDATE's WHERE decides.
	const before = await getSettings(db);
	const changed = FIELDS.filter((field) => COLUMNS[field].stored(before) !== next[field]);

	const [update] = await db.batch([
		db
			.prepare(
				`UPDATE settings
				    SET room_price_kobo = ?1, room_block = ?2, room_cutoff_at = ?3
				  WHERE id = 1
				    AND COALESCE(?2, 0) >= ${roomsTakenSql("?4")}
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?5 AND role = 'admin' AND active = 1)`,
			)
			.bind(next.roomPrice, next.roomBlock, next.lastRoomDay, now, admin.id),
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

	const [isAdmin, taken] = await db.batch<{ ok?: number; taken?: number }>([
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
		db.prepare(`SELECT ${roomsTakenSql("?1")} AS taken`).bind(now),
	]);
	if (isAdmin.results.length === 0) return { ok: false, reason: "forbidden" };
	return { ok: false, reason: "rooms-below-taken", roomsTaken: taken.results[0]?.taken ?? 0 };
}
