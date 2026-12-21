import { auditAfter } from "./audit";
import { text } from "./content/ordered";
import { naira } from "./money";
import type { RoomAvailability } from "./rooms/rooms";
import { CONTACT_EMAIL, VENUE } from "./site";

/**
 * The Stay page (spec: Design > Public site): the venue, directions, the
 * map link, the Accommodation offer and, once the hotel confirms it, early
 * check-in. The offer is worded from `settings`, so it reads well while the
 * room price, Room Block and Room Cut-off are still unknown.
 */

const LAGOS_DATE = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Africa/Lagos",
	weekday: "long",
	day: "numeric",
	month: "long",
	year: "numeric",
});

/** "Saturday 28 November 2026": the Lagos day a deadline ends, for a deadline that is the first instant it no longer allows. */
export function lastDayBefore(deadline: number): string {
	return LAGOS_DATE.format(deadline - 1).replace(",", "");
}

export interface RoomSettings {
	roomPriceKobo: number | null;
	roomBlock: number | null;
	/** Rooms may be added or changed while `now < roomCutoffAt`; null until the hotel sets it. */
	roomCutoffAt: number | null;
}

export interface AccommodationOffer {
	/** The room price as naira, or null while unknown. */
	price: string | null;
	lines: string[];
	/** False once the Room Cut-off has passed. */
	open: boolean;
}

export function accommodationOffer(rooms: RoomSettings, now: number): AccommodationOffer {
	const price = rooms.roomPriceKobo === null ? null : naira(rooms.roomPriceKobo);
	const open = rooms.roomCutoffAt === null || now < rooms.roomCutoffAt;
	const offered = price !== null && Boolean(rooms.roomBlock);

	const priceLine =
		price === null
			? "The Deluxe Suite price is coming soon."
			: `${price} for the Deluxe Suite, on top of your ticket.${rooms.roomBlock === null ? "" : ` ${rooms.roomBlock} suites in all.`}`;
	const bookingLine = !offered
		? `Booking opens once the hotel confirms the ${price === null ? "price" : "suites"}.`
		: open
			? `One Deluxe Suite per booking. Add it when you register, or later by emailing ${CONTACT_EMAIL} or asking the Rep who sold you your ticket.`
			: null;
	const cutoffLine =
		rooms.roomCutoffAt === null
			? "The last day to add or change a Deluxe Suite is set by the hotel and will be shown here."
			: open
				? `Add or change a Deluxe Suite until ${lastDayBefore(rooms.roomCutoffAt)}.`
				: `The last day to add or change a Deluxe Suite was ${lastDayBefore(rooms.roomCutoffAt)}.`;

	return {
		price,
		lines: [
			"The Deluxe Suite, for the night of Saturday 5 December, at the venue.",
			"It sleeps two: you and your Plus-One.",
			priceLine,
			...(bookingLine === null ? [] : [bookingLine]),
			cutoffLine,
		],
		open,
	};
}

/** The room column of Home's offer, worded from what Register offers right now. */
export function roomOfferLine(ticketPrice: string, rooms: RoomAvailability): string {
	const lead = `Not part of the ${ticketPrice}.`;
	if (rooms.state === "not-offered") return `${lead} Deluxe Suites at ${VENUE.shortName} open soon, at extra cost.`;
	if (rooms.state === "open") return `${lead} Add a Deluxe Suite at ${VENUE.shortName} for ${naira(rooms.priceKobo)} when you get your ticket.`;
	return `${lead} Deluxe Suites are no longer available through us.`;
}

/** The lead of Home's Stay section: a room is extra, and is offered only while Register offers one. */
export function homeStayLead(rooms: RoomAvailability): string {
	const lead = `${VENUE.shortName} is the venue and the hotel, so you can sleep steps from the party.`;
	if (rooms.state === "open") return `${lead} A Deluxe Suite costs extra: add one when you get your ticket.`;
	if (rooms.state === "not-offered") return `${lead} Deluxe Suites open soon.`;
	return lead;
}

export const STAY_LIMITS = { directions: 1500, earlyCheckin: 300 } as const;

export interface StayDetails {
	/** How to get to the venue; null until an Admin writes it. */
	directions: string | null;
	/** The hotel's early check-in offer; null until it is confirmed. */
	earlyCheckin: string | null;
}

export interface StayPage extends StayDetails, RoomSettings {
	/** The Ticket price, for the page's call to register. */
	priceKobo: number;
}

/** Everything the Stay page shows, in one D1 round trip. */
export async function loadStay(db: D1Database): Promise<StayPage> {
	const row = await db
		.prepare(
			`SELECT s.price_kobo AS priceKobo, s.room_price_kobo AS roomPriceKobo, s.room_block AS roomBlock, s.room_cutoff_at AS roomCutoffAt,
			        p.directions, p.early_checkin AS earlyCheckin
			   FROM settings s, site_settings p WHERE s.id = 1 AND p.id = 1`,
		)
		.first<StayPage>();
	if (row === null) throw new Error("settings rows are missing: apply the D1 migrations");
	return row;
}

/** Saves the Admin-written Stay text; blank clears it. Logged in the audit log as two settings. */
export async function setStayDetails(
	db: D1Database,
	input: { directions: string | null; earlyCheckin: string | null },
	by: number,
	now: number,
): Promise<{ ok: true } | { ok: false; field: "directions" | "earlyCheckin" }> {
	const directions = text(input.directions, "directions", STAY_LIMITS.directions, true);
	if (!directions.ok) return { ok: false, field: "directions" };
	const earlyCheckin = text(input.earlyCheckin, "earlyCheckin", STAY_LIMITS.earlyCheckin, true);
	if (!earlyCheckin.ok) return { ok: false, field: "earlyCheckin" };

	const change = (column: "directions" | "early_checkin", value: string | null) => [
		db
			.prepare(`UPDATE site_settings SET ${column} = ?1, updated_at = ?2 WHERE id = 1 AND ${column} IS NOT ?1`)
			.bind(value, now),
		auditAfter(db, { by, action: "setting.changed", subject: "setting", subjectId: column, detail: { set: value !== null }, now }),
	];
	await db.batch([...change("directions", directions.value), ...change("early_checkin", earlyCheckin.value)]);
	return { ok: true };
}
