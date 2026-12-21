import type { Settings } from "../settings";

/**
 * Whether a new Squad can be started at `now` (docs/specs/squads.md, Decisions
 * > On sale): the Admin's switch is on, online sales have opened, and Squads
 * have not reached their end. For what pages show; the statement that starts a
 * Squad checks the same three in its own WHERE. A Squad already started can
 * still be paid after its end.
 */
export function squadsOpen(settings: Pick<Settings, "squadsOn" | "salesOpenAt" | "squadsEndAt">, now: number): boolean {
	return settings.squadsOn && now >= settings.salesOpenAt && now < settings.squadsEndAt;
}

/**
 * `squadsOpen` as SQL, for the WHERE of the statement that starts a Squad:
 * `s` is the settings row's alias and `now` an SQL parameter such as `?4`.
 */
export function squadOpenSql(s: string, now: string): string {
	return `(${s}.squads_on = 1 AND ${now} >= ${s}.sales_open_at AND ${now} < ${s}.squads_end_at)`;
}
