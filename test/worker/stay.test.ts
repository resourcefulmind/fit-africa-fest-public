import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { accommodationOffer, homeStayLead, lastDayBefore, loadStay, roomOfferLine, setStayDetails } from "../../src/lib/stay";

const OCT_20 = Date.parse("2026-10-20T12:00:00+01:00");
const unknown = { roomPriceKobo: null, roomBlock: null, roomCutoffAt: null };

describe("the last day before a deadline", () => {
	it("is the Lagos date of the moment before it, so a midnight deadline names the day it ends", () => {
		// The Change Deadline: changes allowed while now < 29 November 00:00 WAT.
		expect(lastDayBefore(Date.parse("2026-11-29T00:00:00+01:00"))).toBe("Saturday 28 November 2026");
		expect(lastDayBefore(Date.parse("2026-11-20T18:00:00+01:00"))).toBe("Friday 20 November 2026");
	});
});

describe("the Accommodation offer on Stay", () => {
	it("reads well while the hotel has confirmed nothing", () => {
		expect(accommodationOffer(unknown, OCT_20)).toEqual({
			price: null,
			lines: [
				"The Deluxe Suite, for the night of Saturday 5 December, at the venue.",
				"It sleeps two: you and your Plus-One.",
				"The Deluxe Suite price is coming soon.",
				"Booking opens once the hotel confirms the price.",
				"The last day to add or change a Deluxe Suite is set by the hotel and will be shown here.",
			],
			open: true,
		});
	});

	it("names the price, the number of rooms and the last day once they are set", () => {
		const offer = accommodationOffer(
			{ roomPriceKobo: 9_500_000, roomBlock: 40, roomCutoffAt: Date.parse("2026-11-21T00:00:00+01:00") },
			OCT_20,
		);

		expect(offer).toEqual({
			price: "₦95,000",
			lines: [
				"The Deluxe Suite, for the night of Saturday 5 December, at the venue.",
				"It sleeps two: you and your Plus-One.",
				"₦95,000 for the Deluxe Suite, on top of your ticket. 40 suites in all.",
				"One Deluxe Suite per booking. Add it when you register, or later by emailing hello@fitafricafest.com or asking the Rep who sold you your ticket.",
				"Add or change a Deluxe Suite until Friday 20 November 2026.",
			],
			open: true,
		});
	});

	it("says booking waits for the rooms when the price is set but the Room Block is not", () => {
		const offer = accommodationOffer({ roomPriceKobo: 9_500_000, roomBlock: null, roomCutoffAt: null }, OCT_20);

		expect(offer.lines).toContain("Booking opens once the hotel confirms the suites.");
	});

	it("names the last day once the Room Cut-off has passed, and stops offering to add one", () => {
		const cutoff = Date.parse("2026-11-21T00:00:00+01:00");

		const offer = accommodationOffer({ roomPriceKobo: 9_500_000, roomBlock: 40, roomCutoffAt: cutoff }, cutoff);

		expect(offer.open).toBe(false);
		expect(offer.lines.at(-1)).toBe("The last day to add or change a Deluxe Suite was Friday 20 November 2026.");
		expect(offer.lines.join(" ")).not.toMatch(/Add it when you register/);
	});
});

describe("the room wording on Home", () => {
	const open = { state: "open", priceKobo: 9_500_000, left: 12, cutoffAt: null } as const;
	const closed = { state: "closed", priceKobo: 9_500_000, cutoffAt: OCT_20 } as const;
	const soldOut = { state: "sold-out", priceKobo: 9_500_000, cutoffAt: null } as const;

	it("offers a room only while Register does, and always says it costs extra", () => {
		expect(roomOfferLine("₦60,000", { state: "not-offered" })).toBe(
			"Not part of the ₦60,000. Deluxe Suites at Welcome Centre open soon, at extra cost.",
		);
		expect(roomOfferLine("₦60,000", open)).toBe(
			"Not part of the ₦60,000. Add a Deluxe Suite at Welcome Centre for ₦95,000 when you get your ticket.",
		);
		expect(roomOfferLine("₦60,000", closed)).toBe("Not part of the ₦60,000. Deluxe Suites are no longer available through us.");
		expect(roomOfferLine("₦60,000", soldOut)).toBe("Not part of the ₦60,000. Deluxe Suites are no longer available through us.");
	});

	it("leads the Stay section with the venue, and asks for a room only while one can be added", () => {
		const lead = "Welcome Centre is the venue and the hotel, so you can sleep steps from the party.";
		expect(homeStayLead({ state: "not-offered" })).toBe(`${lead} Deluxe Suites open soon.`);
		expect(homeStayLead(open)).toBe(`${lead} A Deluxe Suite costs extra: add one when you get your ticket.`);
		expect(homeStayLead(closed)).toBe(lead);
		expect(homeStayLead(soldOut)).toBe(lead);
	});
});

describe("the Stay text an Admin writes", () => {
	const ADMIN_ID = 1;

	it("shows on Stay with the room settings, clears when left blank, and logs only real changes", async () => {
		await env.DB.batch([
			env.DB.prepare("DELETE FROM audit_log"),
			env.DB.prepare(
				"INSERT OR IGNORE INTO staff (id, email, name, role, active, created_at) VALUES (?1, 'admin@example.test', 'Sample Admin', 'admin', 1, 0)",
			).bind(ADMIN_ID),
		]);

		expect(await loadStay(env.DB)).toEqual({ ...unknown, priceKobo: 6_000_000, directions: null, earlyCheckin: null });

		expect(await setStayDetails(env.DB, { directions: " Sample directions. ", earlyCheckin: "" }, ADMIN_ID, OCT_20)).toEqual({ ok: true });
		expect(await setStayDetails(env.DB, { directions: "Sample directions.", earlyCheckin: "  " }, ADMIN_ID, OCT_20)).toEqual({ ok: true });
		expect(await loadStay(env.DB)).toMatchObject({ directions: "Sample directions.", earlyCheckin: null });

		await setStayDetails(env.DB, { directions: "", earlyCheckin: "Sample early check-in." }, ADMIN_ID, OCT_20);
		expect(await loadStay(env.DB)).toMatchObject({ directions: null, earlyCheckin: "Sample early check-in." });

		const audit = await env.DB.prepare("SELECT subject_id, detail FROM audit_log ORDER BY id").all();
		expect(audit.results).toEqual([
			{ subject_id: "directions", detail: '{"set":true}' },
			{ subject_id: "directions", detail: '{"set":false}' },
			{ subject_id: "early_checkin", detail: '{"set":true}' },
		]);
	});

	it("refuses text that is too long and keeps what was there", async () => {
		const before = await loadStay(env.DB);

		expect(await setStayDetails(env.DB, { directions: "x".repeat(1501), earlyCheckin: "" }, ADMIN_ID, OCT_20)).toEqual({ ok: false, field: "directions" });
		expect(await setStayDetails(env.DB, { directions: "", earlyCheckin: "x".repeat(301) }, ADMIN_ID, OCT_20)).toEqual({ ok: false, field: "earlyCheckin" });
		expect(await loadStay(env.DB)).toEqual(before);
	});
});
