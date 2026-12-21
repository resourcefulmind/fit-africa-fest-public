import { describe, expect, it } from "vitest";
import { eventTime, formatLagosTime } from "../../src/lib/event";

describe("event day helpers", () => {
	it("reads an Admin's HH:MM as Lagos time on 5 December, whatever zone the Worker runs in", () => {
		expect(eventTime("07:00")).toBe(Date.parse("2026-12-05T06:00:00Z"));
		expect(eventTime(" 23:30 ")).toBe(Date.parse("2026-12-05T22:30:00Z"));
		for (const bad of ["7:00", "24:00", "12:60", "", "noon"]) expect(eventTime(bad), bad).toBeNull();
	});

	it("shows times back in Lagos time", () => {
		expect(formatLagosTime(Date.parse("2026-12-05T06:00:00Z"))).toBe("07:00");
		expect(formatLagosTime(Date.parse("2026-12-05T23:15:00Z"))).toBe("00:15");
	});
});
