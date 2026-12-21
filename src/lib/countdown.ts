import { EVENT_DAY_START, lagosDay } from "./event";
import { VENUE } from "./site";

/** What the band's countdown shows. */
export type Countdown =
	| { kind: "days"; value: number }
	| { kind: "hours"; value: number }
	| { kind: "today" }
	| { kind: "live" }
	| { kind: "over" };

/**
 * Lagos calendar days to 5 December, then hours to the first Programme item
 * on the day itself. `firstStartAt` is null until the Programme has a time.
 * `lastAt`, the Programme's last end, keeps it "On now" through a night that
 * runs past midnight.
 * Computed on the server at render, so the phone's clock and time zone never matter.
 */
/** The band's numeral and caption, and the final call's closing words. */
export function describeCountdown(c: Countdown): { numeral: string; caption: string; sentence: string } {
	const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
	switch (c.kind) {
		case "days":
			return { numeral: String(c.value), caption: `${c.value === 1 ? "day" : "days"} to go`, sentence: `${plural(c.value, "day")} to go.` };
		case "hours":
			return { numeral: String(c.value), caption: `${c.value === 1 ? "hour" : "hours"} to go`, sentence: `${plural(c.value, "hour")} to go.` };
		case "today":
			return { numeral: "Today", caption: "See you there", sentence: "Today." };
		case "live":
			return { numeral: "On now", caption: `At ${VENUE.shortName}`, sentence: "On now." };
		case "over":
			return { numeral: "Done", caption: "Thank you, Lagos", sentence: "Thank you." };
	}
}

export function countdown(now: number, firstStartAt: number | null, lastAt: number | null = null): Countdown {
	if (firstStartAt !== null && lastAt !== null && now >= firstStartAt && now < lastAt) return { kind: "live" };
	const days = lagosDay(EVENT_DAY_START) - lagosDay(now);
	if (days > 0) return { kind: "days", value: days };
	if (days < 0) return { kind: "over" };
	if (firstStartAt === null) return { kind: "today" };
	if (now >= firstStartAt) return { kind: "live" };
	return { kind: "hours", value: Math.ceil((firstStartAt - now) / 3_600_000) };
}
