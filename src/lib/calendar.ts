/**
 * "Add to calendar": one event for the day, offered as a Google Calendar link
 * (most Android phones) and an iCalendar file (iPhone, Outlook and the rest).
 * The hours follow the Programme, so an Admin's edit moves the entry too; while
 * the Programme has no times it is a whole-day event on 5 December.
 */
import { EVENT_DATE, EVENT_DAY_START } from "./event";
import { BRAND_LINE, VENUE } from "./site";

/**
 * The earliest start and the latest end on the Programme, null while no item
 * has a time. When the item that starts last has no end yet, the day is taken
 * to run to midnight, so the entry never ends as that item begins.
 */
export const PROGRAMME_SPAN = `SELECT MIN(starts_at) AS first,
	MAX(MAX(COALESCE(ends_at, starts_at)),
	    CASE WHEN (SELECT l.ends_at FROM programme_items l WHERE l.starts_at IS NOT NULL
	                ORDER BY l.starts_at DESC, l.ends_at DESC LIMIT 1) IS NULL
	         THEN ${EVENT_DAY_START + 86_400_000} ELSE 0 END) AS last
	FROM programme_items`;

export interface ProgrammeSpan {
	first: number | null;
	last: number | null;
}

export async function programmeSpan(db: D1Database): Promise<ProgrammeSpan> {
	return (await db.prepare(PROGRAMME_SPAN).first<ProgrammeSpan>()) ?? { first: null, last: null };
}

export interface CalendarEvent {
	/** Null for a whole-day event: the Programme has no start, or no time after it. */
	hours: { start: number; end: number } | null;
	description: string;
	url: string;
}

const TITLE = "Fit Africa Fest";
const LOCATION = `${VENUE.name}, ${VENUE.street}, ${VENUE.area}`;
// The same UID on every copy, so adding the Ticket's entry over the public one updates it.
const UID = "fit-africa-fest-2026@fitafricafest.com";
const HOUR_MS = 3_600_000;
// The reminder: 6pm Lagos time the evening before.
const REMINDER_AT = EVENT_DAY_START - 6 * HOUR_MS;

/** The day's event; with a Ticket link, the entry carries it so the QR code is a tap away on the morning. */
export function calendarEvent(span: ProgrammeSpan, origin: string, ticketUrl?: string): CalendarEvent {
	const { first, last } = span;
	const programme = `Programme: ${origin}/programme`;
	return {
		hours: first !== null && last !== null && last > first ? { start: first, end: last } : null,
		description: ticketUrl
			? `Show your ticket QR code at the gate: ${ticketUrl}\n${programme}`
			: `${BRAND_LINE} Bring your ticket QR code to the gate.\n${programme}`,
		url: ticketUrl ?? origin,
	};
}

/** `20261205T070000Z`, an instant in UTC. */
const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** `20261205`, a date with no time. */
const day = (ymd: string) => ymd.replace(/-/g, "");
const DAY = day(EVENT_DATE);
const NEXT_DAY = day(new Date(Date.parse(`${EVENT_DATE}T00:00:00Z`) + 24 * HOUR_MS).toISOString().slice(0, 10));

export function googleCalendarUrl(event: CalendarEvent): string {
	const params = new URLSearchParams({
		action: "TEMPLATE",
		text: TITLE,
		dates: event.hours ? `${utc(event.hours.start)}/${utc(event.hours.end)}` : `${DAY}/${NEXT_DAY}`,
		details: event.description,
		location: LOCATION,
		ctz: "Africa/Lagos",
	});
	return `https://calendar.google.com/calendar/render?${params}`;
}

/** RFC 5545 text: backslash, semicolon, comma and newline escaped. */
const escapeText = (value: string) => value.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");

/** RFC 5545 folds lines longer than 75 octets onto continuation lines that start with a space. */
function fold(line: string): string {
	const bytes = new TextEncoder();
	const parts: string[] = [];
	let current = "";
	for (const char of line) {
		const limit = parts.length === 0 ? 75 : 74;
		if (bytes.encode(current + char).length > limit) {
			parts.push(current);
			current = char;
		} else {
			current += char;
		}
	}
	parts.push(current);
	return parts.join("\r\n ");
}

/** The iCalendar file, with a reminder at 6pm the evening before. */
export function icsFile(event: CalendarEvent, now: number): string {
	// A whole-day event starts at floating midnight, so 6 hours before it is 6pm the day before.
	const reminder = event.hours ? Math.round((event.hours.start - REMINDER_AT) / 60_000) : 6 * 60;
	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Fit Africa Fest//Tickets//EN",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${UID}`,
		`DTSTAMP:${utc(now)}`,
		...(event.hours
			? [`DTSTART:${utc(event.hours.start)}`, `DTEND:${utc(event.hours.end)}`]
			: [`DTSTART;VALUE=DATE:${DAY}`, `DTEND;VALUE=DATE:${NEXT_DAY}`]),
		`SUMMARY:${TITLE}`,
		`LOCATION:${escapeText(LOCATION)}`,
		`DESCRIPTION:${escapeText(event.description)}`,
		`URL:${event.url}`,
		"BEGIN:VALARM",
		"ACTION:DISPLAY",
		`DESCRIPTION:${TITLE} is tomorrow`,
		`TRIGGER:-PT${reminder}M`,
		"END:VALARM",
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return `${lines.map(fold).join("\r\n")}\r\n`;
}

/** The headers an `.ics` response carries; iPhones open `inline` straight into Calendar. */
export const ICS_HEADERS = {
	"Content-Type": "text/calendar; charset=utf-8",
	"Content-Disposition": 'inline; filename="fit-africa-fest.ics"',
};
