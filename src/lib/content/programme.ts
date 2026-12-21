import { eventTime } from "../event";
import { changed, type ContentChange, type Direction, move, NEXT_POSITION, text } from "./ordered";

/** One row of the day's timetable. Times are instants on 5 December, or null while unknown. */
export interface ProgrammeItem {
	id: number;
	title: string;
	description: string | null;
	/** Shown in place of the time while it is unknown, for example "Morning". */
	label: string | null;
	startsAt: number | null;
	endsAt: number | null;
}

/** What the Admin form posts: times as `HH:MM` Lagos time, empty when unknown. */
export interface ProgrammeInput {
	title: string | null;
	description: string | null;
	label: string | null;
	startTime: string | null;
	endTime: string | null;
}

export const PROGRAMME_LIMITS = { title: 80, description: 300, label: 30 } as const;

export const LIST_PROGRAMME = `SELECT id, title, description, label, starts_at AS startsAt, ends_at AS endsAt
	FROM programme_items ORDER BY position, id`;

export const FIRST_START = "SELECT MIN(starts_at) AS first FROM programme_items";

export async function listProgramme(db: D1Database): Promise<ProgrammeItem[]> {
	return (await db.prepare(LIST_PROGRAMME).all<ProgrammeItem>()).results;
}

/** The countdown target: the earliest start on the Programme, or null while no item has a time. */
export async function firstStartAt(db: D1Database): Promise<number | null> {
	return (await db.prepare(FIRST_START).first<{ first: number | null }>())?.first ?? null;
}

/** Night starts at 5pm Lagos time: anything starting earlier is the day. */
const NIGHT_FROM_HOUR = 17;
const LAGOS_OFFSET_MS = 3_600_000;
const NIGHT_LABEL = /evening|night|party|rave/i;

/**
 * Which half of the day an item belongs to, for Home's By day and By night:
 * by its start time, or while it has none, by its label ("Evening (TBC)").
 */
export function partOfDay(item: Pick<ProgrammeItem, "startsAt" | "label" | "title">): "day" | "night" {
	if (item.startsAt !== null) return new Date(item.startsAt + LAGOS_OFFSET_MS).getUTCHours() >= NIGHT_FROM_HOUR ? "night" : "day";
	return NIGHT_LABEL.test(`${item.label ?? ""} ${item.title}`) ? "night" : "day";
}

/** An end before the start is the next morning, so a night can run past midnight ("20:00 to 04:00"). */
function nextMorningIfEarlier(endsAt: number | null, startsAt: number | null): number | null {
	return endsAt !== null && startsAt !== null && endsAt < startsAt ? endsAt + 86_400_000 : endsAt;
}

function validate(input: ProgrammeInput) {
	const title = text(input.title, "title", PROGRAMME_LIMITS.title);
	if (!title.ok) return title;
	const description = text(input.description, "description", PROGRAMME_LIMITS.description, true);
	if (!description.ok) return description;
	const label = text(input.label, "label", PROGRAMME_LIMITS.label, true);
	if (!label.ok) return label;

	const start = (input.startTime ?? "").trim();
	const end = (input.endTime ?? "").trim();
	const startsAt = start === "" ? null : eventTime(start);
	if (start !== "" && startsAt === null) return { ok: false as const, reason: "invalid" as const, field: "startTime" };
	const endsAt = end === "" ? null : nextMorningIfEarlier(eventTime(end), startsAt);
	if (end !== "" && (endsAt === null || startsAt === null || endsAt <= startsAt)) {
		return { ok: false as const, reason: "invalid" as const, field: "endTime" };
	}
	return { ok: true as const, title: title.value!, description: description.value, label: label.value, startsAt, endsAt };
}

export async function addProgrammeItem(db: D1Database, input: ProgrammeInput, now: number): Promise<ContentChange> {
	const v = validate(input);
	if (!v.ok) return v;
	const row = await db
		.prepare(
			`INSERT INTO programme_items (title, description, label, starts_at, ends_at, position, created_at, updated_at)
			 SELECT ?1, ?2, ?3, ?4, ?5, ${NEXT_POSITION("programme_items")}, ?6, ?6 RETURNING id`,
		)
		.bind(v.title, v.description, v.label, v.startsAt, v.endsAt, now)
		.first<{ id: number }>();
	return { ok: true, id: row!.id };
}

export async function updateProgrammeItem(db: D1Database, id: number, input: ProgrammeInput, now: number): Promise<ContentChange> {
	const v = validate(input);
	if (!v.ok) return v;
	const result = await db
		.prepare(
			`UPDATE programme_items SET title = ?1, description = ?2, label = ?3, starts_at = ?4, ends_at = ?5, updated_at = ?6
			 WHERE id = ?7`,
		)
		.bind(v.title, v.description, v.label, v.startsAt, v.endsAt, now, id)
		.run();
	return changed(result, id);
}

export async function removeProgrammeItem(db: D1Database, id: number): Promise<ContentChange> {
	return changed(await db.prepare("DELETE FROM programme_items WHERE id = ?1").bind(id).run(), id);
}

export const moveProgrammeItem = (db: D1Database, id: number, direction: Direction) => move(db, "programme_items", id, direction);
