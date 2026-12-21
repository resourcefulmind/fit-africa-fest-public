import { availabilityFrom, type RoomAvailability, roomsTakenSql, type RoomSettingsRow } from "../rooms/rooms";
import { type Faq, LIST_FAQS } from "./faqs";
import { PROGRAMME_SPAN, type ProgrammeSpan } from "../calendar";
import { LIST_PROGRAMME, type ProgrammeItem } from "./programme";
import { LIST_SPONSORS, type Sponsor, toSponsor } from "./sponsors";

/** Everything a public page shows that an Admin can change without a deploy. */
export interface SiteContent {
	priceKobo: number;
	capacity: number;
	/** Null until the hotel confirms the room price. */
	roomPriceKobo: number | null;
	/** Whether a room can be added now, so Home words its room lines to match Register. */
	rooms: RoomAvailability;
	programme: ProgrammeItem[];
	/** The countdown target, or null while no Programme item has a time. */
	firstStartAt: number | null;
	/** The Programme's first start and last end, for "Add to calendar". */
	span: ProgrammeSpan;
	sponsors: Sponsor[];
	faqs: Faq[];
}

/** One D1 round trip for the whole page, so a cache miss stays quick. */
export async function loadSiteContent(db: D1Database, now: number = Date.now()): Promise<SiteContent> {
	const [settings, programme, spanRow, sponsors, faqs, rooms] = await db.batch([
		db.prepare("SELECT price_kobo, capacity, room_price_kobo FROM settings WHERE id = 1"),
		db.prepare(LIST_PROGRAMME),
		db.prepare(PROGRAMME_SPAN),
		db.prepare(LIST_SPONSORS),
		db.prepare(LIST_FAQS),
		db
			.prepare(
				`SELECT s.room_price_kobo AS priceKobo, s.room_block AS block, s.room_cutoff_at AS cutoffAt,
				        ${roomsTakenSql("?1")} AS taken
				   FROM settings s WHERE s.id = 1`,
			)
			.bind(now),
	]);
	const row = settings.results[0] as { price_kobo: number; capacity: number; room_price_kobo: number | null } | undefined;
	if (!row) throw new Error("settings row is missing: apply the D1 migrations");
	const span = (spanRow.results[0] as ProgrammeSpan | undefined) ?? { first: null, last: null };

	return {
		priceKobo: row.price_kobo,
		capacity: row.capacity,
		roomPriceKobo: row.room_price_kobo,
		rooms: availabilityFrom((rooms.results[0] as RoomSettingsRow | undefined) ?? null, now),
		programme: programme.results as ProgrammeItem[],
		firstStartAt: span.first,
		span,
		sponsors: (sponsors.results as Parameters<typeof toSponsor>[0][]).map(toSponsor),
		faqs: faqs.results as Faq[],
	};
}
