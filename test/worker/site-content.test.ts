import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { addFaq } from "../../src/lib/content/faqs";
import { addProgrammeItem } from "../../src/lib/content/programme";
import { loadSiteContent } from "../../src/lib/content/site";
import { addSponsor } from "../../src/lib/content/sponsors";

const NOW = Date.parse("2026-10-20T10:00:00+01:00");

describe("the content a public page renders from", () => {
	it("is empty until an Admin adds something, with the launch price and capacity from settings", async () => {
		expect(await loadSiteContent(env.DB)).toEqual({
			priceKobo: 6_000_000,
			capacity: 200,
			roomPriceKobo: null,
			rooms: { state: "not-offered" },
			programme: [],
			firstStartAt: null,
			span: { first: null, last: null },
			sponsors: [],
			faqs: [],
		});
	});

	it("says whether a room can be added now, as Register decides it", async () => {
		await env.DB.prepare("UPDATE settings SET room_price_kobo = 9500000, room_block = 3, room_cutoff_at = ?1 WHERE id = 1")
			.bind(NOW + 60_000)
			.run();
		try {
			expect((await loadSiteContent(env.DB, NOW)).rooms).toEqual({ state: "open", priceKobo: 9_500_000, left: 3, cutoffAt: NOW + 60_000 });
			expect((await loadSiteContent(env.DB, NOW + 60_000)).rooms).toEqual({ state: "closed", priceKobo: 9_500_000, cutoffAt: NOW + 60_000 });
		} finally {
			await env.DB.prepare("UPDATE settings SET room_price_kobo = NULL, room_block = NULL, room_cutoff_at = NULL WHERE id = 1").run();
		}
	});

	it("reads Programme, Sponsors and FAQ in one round trip, in the Admin's order", async () => {
		await addProgrammeItem(env.DB, { title: "Sample session", description: "", label: "", startTime: "08:00", endTime: "" }, NOW);
		await addSponsor({ db: env.DB, media: env.MEDIA }, { name: "Sample Sponsor", website: "" }, null, NOW);
		await addFaq(env.DB, { question: "First?", answer: "One." }, NOW);
		await addFaq(env.DB, { question: "Second?", answer: "Two." }, NOW);

		const content = await loadSiteContent(env.DB);

		expect(content.programme).toMatchObject([{ title: "Sample session", startsAt: Date.parse("2026-12-05T08:00:00+01:00") }]);
		expect(content.firstStartAt).toBe(Date.parse("2026-12-05T08:00:00+01:00"));
		// The only item has no end yet, so the day runs to midnight.
		expect(content.span).toEqual({ first: content.firstStartAt, last: Date.parse("2026-12-06T00:00:00+01:00") });
		expect(content.sponsors).toMatchObject([{ name: "Sample Sponsor", logoUrl: null }]);
		expect(content.faqs.map((faq) => faq.question)).toEqual(["First?", "Second?"]);
	});
});
