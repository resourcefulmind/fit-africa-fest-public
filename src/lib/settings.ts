import { auditAfter } from "./audit";

/** Event-wide settings: the single row of the D1 `settings` table. */
export interface Settings {
	/** Ticket price in kobo (₦1 = 100 kobo). */
	priceKobo: number;
	/** Places on sale, counting people. */
	capacity: number;
	/** Rooms in the Room Block, or null until the hotel confirms it. */
	roomBlock: number | null;
	roomPriceKobo: number | null;
	/** Epoch ms, or null until the hotel confirms it. */
	roomCutoffAt: number | null;
	/** Epoch ms; changes are allowed while `now < changeDeadlineAt`. */
	changeDeadlineAt: number;
	/** Epoch ms. */
	salesOpenAt: number;
	priceFrozen: boolean;
	/** The Squad price in kobo: five Guests together (docs/specs/squads.md). */
	squadPriceKobo: number;
	/** The Admin's switch: Squads are offered only while it is on, before `squadsEndAt`. */
	squadsOn: boolean;
	/** Epoch ms; no new Squad can be started from this instant. */
	squadsEndAt: number;
	/** A Squad is paid, so the Squad price can no longer change. */
	squadPriceFrozen: boolean;
}

interface SettingsRow {
	price_kobo: number;
	capacity: number;
	room_block: number | null;
	room_price_kobo: number | null;
	room_cutoff_at: number | null;
	change_deadline_at: number;
	sales_open_at: number;
	price_frozen: number;
	squad_price_kobo: number;
	squads_on: number;
	squads_end_at: number;
	squad_price_frozen: number;
}

export async function getSettings(db: D1Database): Promise<Settings> {
	const row = await db
		.prepare(
			`SELECT price_kobo, capacity, room_block, room_price_kobo, room_cutoff_at,
			        change_deadline_at, sales_open_at, price_frozen,
			        squad_price_kobo, squads_on, squads_end_at, squad_price_frozen
			   FROM settings WHERE id = 1`,
		)
		.first<SettingsRow>();

	if (row === null) {
		throw new Error("settings row is missing: apply the D1 migrations");
	}

	return {
		priceKobo: row.price_kobo,
		capacity: row.capacity,
		roomBlock: row.room_block,
		roomPriceKobo: row.room_price_kobo,
		roomCutoffAt: row.room_cutoff_at,
		changeDeadlineAt: row.change_deadline_at,
		salesOpenAt: row.sales_open_at,
		priceFrozen: row.price_frozen === 1,
		squadPriceKobo: row.squad_price_kobo,
		squadsOn: row.squads_on === 1,
		squadsEndAt: row.squads_end_at,
		squadPriceFrozen: row.squad_price_frozen === 1,
	};
}

/**
 * The statements that freeze the price once Registration `registrationId` is
 * paid, for the end of the same `db.batch` that makes it paid (Assisted Sale
 * now, verified online payment later). The flag and the paid Registration are
 * written in one transaction, so the price check in `saveSettings` reads one
 * flag instead of counting Registrations. The freeze is logged once, naming
 * whoever made the first paid sale (`by`, or null for the system).
 */
export function freezePriceAfterPaid(
	db: D1Database,
	registrationId: string,
	by: number | null,
	now: number,
): D1PreparedStatement[] {
	return [
		db
			.prepare(
				`UPDATE settings SET price_frozen = 1
				  WHERE id = 1 AND price_frozen = 0
				    AND EXISTS (SELECT 1 FROM registrations WHERE id = ?1 AND status = 'paid')`,
			)
			.bind(registrationId),
		auditAfter(db, { by, action: "settings.price_frozen", subject: "setting", subjectId: "price_kobo", now }),
	];
}
