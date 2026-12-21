import { describe, expect, it } from "vitest";
import { countdown, describeCountdown } from "../../src/lib/countdown";

const wat = (local: string) => Date.parse(`${local}+01:00`);
const FIRST_ITEM = wat("2026-12-05T07:00:00");

describe("countdown to the first Programme item on 5 December (Lagos time)", () => {
	it("counts Lagos calendar days, so it turns over at midnight WAT whatever the hour", () => {
		expect(countdown(wat("2026-10-16T12:00:00"), FIRST_ITEM)).toEqual({ kind: "days", value: 50 });
		expect(countdown(wat("2026-12-03T23:59:59"), FIRST_ITEM)).toEqual({ kind: "days", value: 2 });
		expect(countdown(wat("2026-12-04T00:00:00"), FIRST_ITEM)).toEqual({ kind: "days", value: 1 });
		// 23:30 UTC on 3 December is already 00:30 on 4 December in Lagos.
		expect(countdown(Date.parse("2026-12-03T23:30:00Z"), FIRST_ITEM)).toEqual({ kind: "days", value: 1 });
	});

	it("counts hours on the day itself, rounding up so it never says 0 before the start", () => {
		expect(countdown(wat("2026-12-05T00:00:00"), FIRST_ITEM)).toEqual({ kind: "hours", value: 7 });
		expect(countdown(wat("2026-12-05T06:59:00"), FIRST_ITEM)).toEqual({ kind: "hours", value: 1 });
	});

	it("says it is on once the first item has started, and over once the day has ended", () => {
		expect(countdown(wat("2026-12-05T07:00:00"), FIRST_ITEM)).toEqual({ kind: "live" });
		expect(countdown(wat("2026-12-05T23:59:59"), FIRST_ITEM)).toEqual({ kind: "live" });
		expect(countdown(wat("2026-12-06T00:00:00"), FIRST_ITEM)).toEqual({ kind: "over" });
	});

	it("stays on through a night that ends after midnight, then says it is over", () => {
		const nightEnds = wat("2026-12-06T04:00:00");
		expect(countdown(wat("2026-12-06T01:30:00"), FIRST_ITEM, nightEnds)).toEqual({ kind: "live" });
		expect(countdown(wat("2026-12-06T04:00:00"), FIRST_ITEM, nightEnds)).toEqual({ kind: "over" });
	});

	it("still counts the days before the Programme has a start time, and says today on the day", () => {
		expect(countdown(wat("2026-10-16T12:00:00"), null)).toEqual({ kind: "days", value: 50 });
		expect(countdown(wat("2026-12-05T09:00:00"), null)).toEqual({ kind: "today" });
	});

	it("reads naturally on the band and in the final call", () => {
		expect(describeCountdown({ kind: "days", value: 50 })).toEqual({ numeral: "50", caption: "days to go", sentence: "50 days to go." });
		expect(describeCountdown({ kind: "days", value: 1 })).toEqual({ numeral: "1", caption: "day to go", sentence: "1 day to go." });
		expect(describeCountdown({ kind: "hours", value: 1 })).toEqual({ numeral: "1", caption: "hour to go", sentence: "1 hour to go." });
	});
});
