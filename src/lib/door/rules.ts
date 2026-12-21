/**
 * The Door's rules (spec: Design > Door): which half of the day a scan falls
 * in, how a scanned or typed code is read, and what each scan shows. Pure, so
 * the Door app runs them on the phone with no signal and the tests run them
 * as they are.
 */
import { THE_SWEAT } from "../event";
import { spokenTime } from "../lagos-time";

/** The Sweat, the morning workout, or The Rave, the after party. */
export type Part = "sweat" | "rave";

export type DoorKind = "guest" | "plus_one" | "sweat";

/** One row of the Door list as the phone keeps it: no full phone number and no email. */
export interface DoorEntry {
	code: string;
	name: string;
	kind: DoorKind;
	/** The phone's last 4 digits, or null for a Plus-One with no phone. */
	last4: string | null;
	/** A child's Sweat Pass, signed up by a parent or guardian. */
	minor: boolean;
	/** `upgraded` only for a Sweat Pass whose holder now has a paid Ticket. */
	status: "ok" | "cancelled" | "upgraded";
}

const LAGOS_OFFSET_MS = 3_600_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const timeOfDay = (at: number) => (((at + LAGOS_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;

// The Sweat on the Door runs from an hour before accreditation, while the gate
// is set up, to its end: 05:00 to 11:00 Lagos time.
const SWEAT_FROM = timeOfDay(THE_SWEAT.accreditationAt) - HOUR_MS;
const SWEAT_UNTIL = timeOfDay(THE_SWEAT.endsAt);

/**
 * The half of the day a scan at `at` belongs to, by Lagos time of day, so a
 * gate drill on any day behaves as 5 December will, and 00:00 to 04:00 on
 * 6 December is still The Rave.
 */
export function partAt(at: number): Part {
	const t = timeOfDay(at);
	return t >= SWEAT_FROM && t < SWEAT_UNTIL ? "sweat" : "rave";
}

export const PART_NAME: Record<Part, string> = { sweat: "Morning Workout", rave: "The Rave" };

/** Base32 has no 0, 1 or 8, so a typed one is the letter it looks like. */
const LOOKALIKES: Record<string, string> = { "0": "O", "1": "I", "8": "B" };

/** The shortest typed code the Door accepts: the 8 characters printed under the QR. */
export const TYPED_CODE_LENGTH = 8;

/**
 * The code in a scanned QR (the Ticket's or Sweat Pass's `/t/<code>` link) or
 * in what Door Staff typed (the 8 characters under the QR, or all 26, with any
 * spaces or dots), upper-cased; null when it holds no code. A code shorter
 * than 26 is matched as the start of one.
 */
export function readCode(text: string): string | null {
	const link = /\/t\/([A-Za-z2-7]{26})(?:[/?#.]|$)/.exec(text.trim());
	if (link) return link[1].toUpperCase();
	const typed = text
		.toUpperCase()
		.replace(/[\s.·-]/g, "")
		.replace(/[018]/g, (c) => LOOKALIKES[c]);
	return typed.length >= TYPED_CODE_LENGTH && typed.length <= 26 && /^[A-Z2-7]+$/.test(typed) ? typed : null;
}

/** What the Door screen shows: its colour, its heading, the person and what to do. */
export interface Verdict {
	/** True when this scan is a Check-in, recorded on the phone. */
	admit: boolean;
	/** `workout`, `guest` and `plus_one` are the band to hand over; `stop` is red; `note` sends staff to another code. */
	tone: "workout" | "guest" | "plus_one" | "stop" | "note";
	title: string;
	name: string | null;
	lines: string[];
}

const KIND_NAME: Record<DoorKind, string> = { guest: "Guest", plus_one: "Plus-One", sweat: "Free Workout Pass" };

/** A QR, or typing, that holds no Fit Africa Fest code. */
export const NOT_A_CODE: Verdict = { admit: false, tone: "stop", title: "Not a Fit Africa Fest code", name: null, lines: ["Ask for their ticket or Free Workout Pass from fitafricafest.com."] };

/** Typed characters that start more than one code. */
export const SEVERAL_MATCHES: Verdict = { admit: false, tone: "note", title: "More than one match", name: null, lines: ["Type all of the code, or scan the QR."] };

/**
 * What a scan of `entry` (undefined when the code is not on this phone's list)
 * shows in `part` of the day, given when this Ticket or Sweat Pass already
 * checked in to that part, if it did.
 */
export function decide(entry: DoorEntry | undefined, part: Part, checkedInAt: number | null): Verdict {
	if (!entry) {
		return { admit: false, tone: "stop", title: "Not on this phone's list", name: null, lines: ["Check the code, or get signal so the list can update, then scan again."] };
	}
	const name = entry.name;
	if (entry.status === "cancelled") return { admit: false, tone: "stop", title: "Cancelled", name, lines: ["This ticket was cancelled. Send them to an Admin."] };
	if (entry.kind === "sweat" && entry.status === "upgraded") return { admit: false, tone: "note", title: "Upgraded: scan their Ticket", name, lines: ["This Free Workout Pass became a ticket."] };
	if (entry.kind === "sweat" && part === "rave") return { admit: false, tone: "stop", title: "Free Workout Pass: morning only", name, lines: ["The Rave needs a ticket."] };
	if (checkedInAt !== null) return { admit: false, tone: "stop", title: "Already checked in", name, lines: [`Checked in to ${PART_NAME[part]} at ${spokenTime(checkedInAt)}.`] };
	if (part === "sweat") {
		return { admit: true, tone: "workout", title: KIND_NAME[entry.kind], name, lines: [...(entry.minor ? ["Under 18"] : []), "Workout wristband"] };
	}
	return entry.kind === "guest"
		? { admit: true, tone: "guest", title: "Guest", name, lines: ["Neon wristband"] }
		: { admit: true, tone: "plus_one", title: "Plus-One", name, lines: ["Blue wristband"] };
}

/** How far a Door phone's clock may be from the server's before the Door says so. */
export const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * What the Door says when this phone's clock is `skewMs` behind the server's
 * (negative: ahead), or null when it is close enough. The phone's clock picks
 * the half of the day and stamps each Check-in, so staff set it right while
 * there is signal.
 */
export function clockWarning(skewMs: number): string | null {
	if (Math.abs(skewMs) < CLOCK_SLACK_MS) return null;
	const minutes = Math.round(Math.abs(skewMs) / 60_000);
	const hours = Math.round(minutes / 60);
	const size = minutes < 90 ? `${minutes} minutes` : hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
	return `This phone's clock is ${size} ${skewMs > 0 ? "behind" : "ahead"}, so the Door can show the wrong half of the day. Turn on automatic date and time in Settings.`;
}

/** The most people a Door search shows. */
export const SEARCH_LIMIT = 8;

/** Lower case with accents taken off, so "Adébáyọ̀" is found by "adebayo". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The entries a Door search finds, for Guests without a phone: four digits
 * match the last 4 digits of a phone exactly; otherwise every word typed must
 * start a word of the name, so "ada" finds Ada Okafor and Bisi Adams. Names
 * that start with the search come first, then alphabetical; at most `limit`.
 */
export function searchEntries(entries: DoorEntry[], query: string, limit = SEARCH_LIMIT): DoorEntry[] {
	const q = fold(query.trim());
	if (/^\d{4}$/.test(q)) return entries.filter((e) => e.last4 === q).sort(byName).slice(0, limit);
	const words = q.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	if (words.length === 0 || q.replace(/\s/g, "").length < 2) return [];
	const found = entries.filter((e) => {
		const nameWords = fold(e.name).split(/[^\p{L}\p{N}]+/u);
		return words.every((w) => nameWords.some((n) => n.startsWith(w)));
	});
	return found.sort((a, b) => Number(fold(b.name).startsWith(words[0])) - Number(fold(a.name).startsWith(words[0])) || byName(a, b)).slice(0, limit);
}

const byName = (a: DoorEntry, b: DoorEntry) => a.name.localeCompare(b.name, "en");

/** One Check-in as a Door phone sends it. */
export interface CheckInRecord {
	part: Part;
	code: string;
	/** When the phone recorded it. */
	at: number;
}

/** A Door phone's own id: random, kept until the phone is wiped. */
export const isDeviceId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);

/** `value` as a Check-in, or null when it is not one a Door phone could have made. */
export function readCheckIn(value: unknown): CheckInRecord | null {
	if (typeof value !== "object" || value === null) return null;
	const { part, code, at } = value as Record<string, unknown>;
	if (part !== "sweat" && part !== "rave") return null;
	if (typeof code !== "string" || !/^[A-Z2-7]{26}$/.test(code)) return null;
	if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0) return null;
	return { part, code, at };
}
