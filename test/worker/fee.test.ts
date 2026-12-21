import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { paystackFee, withPaystackFee, withPaystackFeeSql } from "../../src/lib/online/fee";

/** What Paystack keeps of a Naira payment: 1.5% plus ₦100, never more than ₦2,000, and 7.5% VAT on that. */
const paystackKeeps = (kobo: number) => Math.min(kobo * 0.015 + 10_000, 200_000) * 1.075;

describe("Paystack's fee, paid by the Guest on top", () => {
	it("adds ₦929 to ₦50,000 and ₦1,093 to ₦60,000, in whole naira", () => {
		expect(withPaystackFee(5_000_000)).toBe(5_092_900);
		expect(paystackFee(5_000_000)).toBe(92_900);
		expect(withPaystackFee(6_000_000)).toBe(6_109_300);
	});

	it("stops at Paystack's ₦2,000 cap, ₦2,150 with VAT", () => {
		expect(paystackFee(14_500_000)).toBe(215_000);
		expect(paystackFee(50_000_000)).toBe(215_000);
	});

	it("always leaves the committee at least the full price after Paystack's cut, and never a naira more than needed", () => {
		for (let naira = 2_500; naira <= 500_000; naira += 1_250) {
			const kobo = naira * 100;
			const charged = withPaystackFee(kobo);
			expect(charged % 100).toBe(0);
			expect(charged - paystackKeeps(charged)).toBeGreaterThanOrEqual(kobo);
			expect(charged - 100 - paystackKeeps(charged - 100)).toBeLessThan(kobo);
		}
	});

	it("gives the same amount in SQL as in the page, including for a bound number", async () => {
		for (const kobo of [5_000_000, 6_000_000, 9_500_000, 11_000_000, 14_500_000, 12_345_600]) {
			const sql = await env.DB.prepare(`SELECT ${withPaystackFeeSql("?1")} AS charged`).bind(kobo).first<number>("charged");
			expect(sql).toBe(withPaystackFee(kobo));
		}
	});
});
