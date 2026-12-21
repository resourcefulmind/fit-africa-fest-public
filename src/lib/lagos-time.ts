const FORMAT = new Intl.DateTimeFormat("en-NG", {
	timeZone: "Africa/Lagos",
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/** An instant (epoch ms) as Lagos wall-clock time for staff screens, e.g. "3 Nov, 14:00". */
export function lagosTime(at: number): string {
	return FORMAT.format(at);
}

const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", hour12: false });

const SHEET = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Africa/Lagos",
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/** An instant as Lagos date and time for a CSV cell, e.g. "5 Dec 2026, 07:05". */
export function lagosSheetTime(at: number): string {
	return SHEET.format(at);
}

/** An instant as the Lagos clock alone, e.g. "07:05", for times on the day itself. */
export function lagosClock(at: number): string {
	return CLOCK.format(at);
}

// Lagos is WAT, UTC+1 all year, with no daylight saving.
const WAT = "+01:00";
const LAGOS_OFFSET_MS = 3_600_000;
const DAY_MS = 86_400_000;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The Lagos calendar day of `at` in words, e.g. "Sunday 15 November 2026"; `year: false` leaves the year off. */
export function lagosLongDate(at: number, { year = true }: { year?: boolean } = {}): string {
	const d = new Date(at + LAGOS_OFFSET_MS);
	const day = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
	return year ? `${day} ${d.getUTCFullYear()}` : day;
}

/**
 * When online sales open, for Register: "at 09:00 on Sunday 1 November, Lagos
 * time". A midnight start also names the night it falls in, since "00:00 on
 * Sunday" is often read as the end of Sunday.
 */
export function salesOpenInWords(at: number): string {
	const time = lagosDateTimeValue(at).slice(11, 16);
	const when = `at ${time} on ${lagosLongDate(at, { year: false })}, Lagos time`;
	return time === "00:00" ? `${when} (the midnight between ${lagosWeekday(at - 1)} and ${lagosWeekday(at)})` : when;
}

/** The weekday of `at` in Lagos, e.g. "Saturday". */
export function lagosWeekday(at: number): string {
	return WEEKDAYS[new Date(at + LAGOS_OFFSET_MS).getUTCDay()];
}

/** `YYYY-MM-DDTHH:MM` in Lagos time, the value of an `<input type="datetime-local">`. */
export function lagosDateTimeValue(at: number): string {
	return new Date(at + LAGOS_OFFSET_MS).toISOString().slice(0, 16);
}

/** `YYYY-MM-DD`, the Lagos calendar day `at` falls on, the value of an `<input type="date">`. */
export function lagosDateValue(at: number): string {
	return lagosDateTimeValue(at).slice(0, 10);
}

/**
 * The instant of a Lagos wall-clock time typed as `YYYY-MM-DDTHH:MM`, or null
 * when it is not a real time (such as 30 February).
 */
export function parseLagosDateTime(value: string): number | null {
	const text = value.trim();
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return null;
	const at = Date.parse(`${text}:00${WAT}`);
	return Number.isNaN(at) || lagosDateTimeValue(at) !== text ? null : at;
}

/**
 * The instant a Lagos calendar day (`YYYY-MM-DD`) ends: midnight WAT at the
 * start of the next day, so "until 23:59 on that day" is `now < end`. Null
 * when it is not a real day.
 */
export function lagosDayEnd(day: string): number | null {
	const start = parseLagosDateTime(`${day.trim()}T00:00`);
	return start === null ? null : start + DAY_MS;
}

/** The last Lagos calendar day before instant `end`, as `YYYY-MM-DD`: the inverse of `lagosDayEnd`. */
export function lagosLastDay(end: number): string {
	return lagosDateValue(end - 1);
}

/** Lagos time as said aloud: "6am", "7:30pm"; `bare: true` drops the am or pm ("we move at 7"). */
export function spokenTime(at: number, { bare = false }: { bare?: boolean } = {}): string {
	const d = new Date(at + LAGOS_OFFSET_MS);
	const h = d.getUTCHours();
	const m = d.getUTCMinutes();
	const hour = `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
	return bare ? hour : `${hour}${h < 12 ? "am" : "pm"}`;
}

/** A day and time as said aloud, e.g. "1 November at 9am". */
export function spokenDayTime(at: number): string {
	const d = new Date(at + LAGOS_OFFSET_MS);
	return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} at ${spokenTime(at)}`;
}

/** A day in Lagos with its ordinal, as the festival's emails write it: "Thursday 26th November". */
export function lagosOrdinalDay(at: number): string {
	const d = new Date(at + LAGOS_OFFSET_MS);
	const day = d.getUTCDate();
	const suffix = day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th";
	return `${WEEKDAYS[d.getUTCDay()]} ${day}${suffix} ${MONTHS[d.getUTCMonth()]}`;
}
