import { describe, expect, it } from "vitest";
import { parseNaira } from "../../src/lib/money";

describe("an amount typed in naira", () => {
	it("reads as kobo however it is written", () => {
		expect(parseNaira("60000")).toBe(6_000_000);
		expect(parseNaira(" 60,000 ")).toBe(6_000_000);
		expect(parseNaira("₦120,000")).toBe(12_000_000);
		expect(parseNaira("N60000")).toBe(6_000_000);
		expect(parseNaira("60000.5")).toBe(6_000_050);
		expect(parseNaira("60,000.05")).toBe(6_000_005);
	});

	it("is refused when it is not a plain amount", () => {
		for (const text of ["", "  ", "abc", "-60000", "60000.555", "6e4", "60.000.00", "1,2,3x"]) {
			expect(parseNaira(text), text).toBeNull();
		}
	});
});
