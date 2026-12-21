import { lagosDateValue, lagosDayEnd } from "../../src/lib/lagos-time";

const DAY_MS = 86_400_000;

/**
 * The Change Deadline and the end of Squad sales on the e2e server: the end of
 * the Lagos day 30 days after the run starts, so neither has passed whatever
 * today's date is. `playwright.config.ts` sets it once, and its workers inherit
 * the value, so a run that crosses midnight still agrees with itself.
 */
export function e2eDeadline(): number {
	process.env.E2E_DEADLINE_AT ??= String(lagosDayEnd(lagosDateValue(Date.now() + 30 * DAY_MS)));
	return Number(process.env.E2E_DEADLINE_AT);
}

/** The last day before the e2e deadline, as the settings form takes it (`YYYY-MM-DD`), for the Change Deadline and the Room Cut-off. */
export const e2eLastChangeDay = () => lagosDateValue(e2eDeadline() - 1);
