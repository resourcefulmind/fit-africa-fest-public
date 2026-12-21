import { describe, expect, it } from "vitest";
import {
	activityDetail,
	failedEmailsDetail,
	moreFailedEmails,
	placesHeldLine,
	takingsHeadroom,
	type Activity,
} from "../../src/lib/admin/dashboard";
import { FORBIDDEN_TEXT, forbidden, SALE_NOT_FOUND_TEXT, saleNotFound } from "../../src/lib/auth/refusals";
import { salesOpenInWords } from "../../src/lib/lagos-time";
import { paidByWords, saleSummary } from "../../src/lib/sales/sale-words";

// Copy that depends on state, worded in pure functions so each state is checked here.

describe("when online sales open, on Register", () => {
	it("names the night a midnight start falls in, so 00:00 on Sunday is not read as the end of Sunday", () => {
		expect(salesOpenInWords(Date.parse("2026-11-01T00:00:00+01:00"))).toBe(
			"at 00:00 on Sunday 1 November, Lagos time (the midnight between Saturday and Sunday)",
		);
	});

	it("leaves the bracket off any other time", () => {
		expect(salesOpenInWords(Date.parse("2026-11-01T09:30:00+01:00"))).toBe("at 09:30 on Sunday 1 November, Lagos time");
	});
});

describe("the Sale page summary", () => {
	const cash = { channel: "assisted", payment: "cash", amountKobo: 6_000_000, paidAt: Date.parse("2026-11-03T14:00:00+01:00") } as const;

	it("tells the Rep what they owe only on arriving from Record sale", () => {
		expect(saleSummary(cash, { justRecorded: true })).toBe("Sale recorded. You now owe ₦60,000 more until you hand it over.");
	});

	it("gives the plain facts on any later visit, since a Handover may have settled it", () => {
		expect(saleSummary(cash, { justRecorded: false })).toBe("Sold for ₦60,000 in cash, 3 Nov, 14:00.");
		expect(saleSummary({ ...cash, payment: "transfer" }, { justRecorded: false })).toBe("Sold for ₦60,000 by transfer, 3 Nov, 14:00.");
	});

	it("never says an online sale is owed by anyone", () => {
		const online = { ...cash, channel: "online", payment: null } as const;
		expect(saleSummary(online, { justRecorded: true })).toBe("Sold for ₦60,000 online, 3 Nov, 14:00.");
	});

	it("says an online Registration was paid through Paystack, not in cash", () => {
		expect(paidByWords({ channel: "online", payment: null })).toBe("Paystack (online)");
		expect(paidByWords({ channel: "assisted", payment: "transfer" })).toBe("Transfer");
		expect(paidByWords({ channel: "assisted", payment: "cash" })).toBe("Cash");
	});
});

describe("the Admin dashboard lines", () => {
	it("counts the room left before the Paystack limit in payments, since one payment can carry a Plus-One", () => {
		// Each online payment is ₦60,000 plus Paystack's ₦1,093.
		expect(takingsHeadroom(12_500_000, 800_000_000, 6_000_000)).toBe(
			"₦125,000 left before ₦8,000,000: room for about 2 more online payments of ₦61,093.",
		);
		expect(takingsHeadroom(6_109_300, 800_000_000, 6_000_000)).toBe(
			"₦61,093 left before ₦8,000,000: room for about 1 more online payment of ₦61,093.",
		);
		expect(takingsHeadroom(6_000_000, 800_000_000, 6_000_000)).toBe(
			"₦60,000 left before ₦8,000,000: not enough for another online payment of ₦61,093, so online checkout has closed.",
		);
	});

	it("says where the failed Ticket emails past the first five are, since Guests does not list failures", () => {
		expect(moreFailedEmails(3)).toBe("and 3 more: find each one under Guests and open their Sale page.");
		expect(failedEmailsDetail(7)).toBe(
			"7 Ticket emails failed after 5 tries. Resend each from the Guest's Sale page, or send the Ticket on WhatsApp.",
		);
	});

	it("gives held and free Places side by side, not one as the cause of the other", () => {
		expect(placesHeldLine(0, 150)).toBe("None held right now; 150 free.");
		expect(placesHeldLine(4, 146)).toBe("4 more held right now; 146 free.");
	});

	it("writes a changed date setting as the rest of the screen writes dates", () => {
		const setting = (subjectId: string, detail: Record<string, unknown>): Activity => ({
			id: 1,
			at: 0,
			action: "setting.changed",
			subject: "setting",
			subjectId,
			actorName: null,
			detail,
			subjectName: null,
			ticketKind: null,
			guestName: null,
			places: null,
		});
		expect(activityDetail(setting("sales_open_at", { to: "2026-11-01T00:00" }))).toBe("Online sales open, now Sunday 1 November at 00:00");
		expect(activityDetail(setting("change_deadline_at", { lastDayTo: "2026-11-28" }))).toBe("Change Deadline, now Saturday 28 November");
	});
});

describe("the replies to a page a volunteer cannot use", () => {
	it("say where to go next, with the status codes the pages always sent", async () => {
		const refused = forbidden();
		expect(refused.status).toBe(403);
		expect(await refused.text()).toBe(FORBIDDEN_TEXT);
		expect(FORBIDDEN_TEXT).toBe("This page is not open to your role. Go back to your staff home.");

		const missing = saleNotFound();
		expect(missing.status).toBe(404);
		expect(await missing.text()).toBe(SALE_NOT_FOUND_TEXT);
		expect(SALE_NOT_FOUND_TEXT).toBe("This sale is not on your list. Go back to Your sales.");
	});
});
