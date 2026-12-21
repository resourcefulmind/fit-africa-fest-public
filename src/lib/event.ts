/** Facts about the day itself, and Lagos time (WAT, UTC+1 all year, no daylight saving). */

/** Saturday 5 December 2026, as a Lagos calendar date. */
export const EVENT_DATE = "2026-12-05";

/** Midnight in Lagos at the start of the event day. */
export const EVENT_DAY_START = Date.parse(`${EVENT_DATE}T00:00:00+01:00`);

const LAGOS_OFFSET_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The Lagos calendar day `ms` falls on, as a day number. */
export function lagosDay(ms: number): number {
	return Math.floor((ms + LAGOS_OFFSET_MS) / DAY_MS);
}

/** The instant of `HH:MM` Lagos time on the event day, or null when `time` is not a valid `HH:MM`. */
export function eventTime(time: string): number | null {
	const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
	return match ? Date.parse(`${EVENT_DATE}T${match[1]}:${match[2]}:00+01:00`) : null;
}

/** `HH:MM` in Lagos time, whatever time zone the server or phone is in. */
export function formatLagosTime(ms: number): string {
	const d = new Date(ms + LAGOS_OFFSET_MS);
	return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/**
 * The Sweat, the morning workout (docs/specs/sweat-pass.md): accreditation,
 * start and end. Programme items carry no type, so these are the one place
 * the copy, the email and the Door rule read them from.
 */
export const THE_SWEAT = {
	accreditationAt: Date.parse(`${EVENT_DATE}T06:00:00+01:00`),
	startsAt: Date.parse(`${EVENT_DATE}T07:00:00+01:00`),
	/** Sweat Pass sign-up closes, and the Door stops admitting Sweat Passes, at this time. */
	endsAt: Date.parse(`${EVENT_DATE}T11:00:00+01:00`),
} as const;
