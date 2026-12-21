import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getSettings } from "../../src/lib/settings";

describe("settings", () => {
	it("holds the launch values from the spec once migrations are applied", async () => {
		expect(await getSettings(env.DB)).toEqual({
			priceKobo: 6_000_000, // ₦60,000
			capacity: 200,
			roomBlock: null,
			roomPriceKobo: null,
			roomCutoffAt: null,
			// Changes allowed while now < this: through 23:59:59.999 WAT on 28 November.
			changeDeadlineAt: Date.parse("2026-11-29T00:00:00+01:00"),
			salesOpenAt: Date.parse("2026-11-01T00:00:00+01:00"),
			priceFrozen: false,
			// Squads (docs/specs/squads.md): ₦200,000 for five, off until an Admin switches them on.
			squadPriceKobo: 20_000_000,
			squadsOn: false,
			squadsEndAt: Date.parse("2026-12-02T23:59:00+01:00"),
			squadPriceFrozen: false,
		});
	});
});
