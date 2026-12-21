/**
 * Paystack's fee, paid by the Guest on top of an online payment (spec:
 * Decisions > Paystack fee). Paystack takes 1.5% plus ₦100 of a Naira
 * payment, never more than ₦2,000, and 7.5% VAT on that fee, so the Guest is
 * charged the smallest whole naira amount that leaves the committee the full
 * price after Paystack's cut. Assisted Sales pay a Rep, so they never carry it.
 *
 * Paystack waives the ₦100 below ₦2,500; every amount here is far above that.
 * The fee Paystack actually took is kept on each payment (`payments.fees_kobo`):
 * if the live payment drill shows no VAT on it, set `VAT_PER_THOUSAND` to 0.
 */

const PERCENT_PER_THOUSAND = 15;
const FLAT_KOBO = 10_000;
const CAP_KOBO = 200_000;
const VAT_PER_THOUSAND = 75;

// The same three with VAT on: per million, and kobo. All whole numbers.
const RATE_PER_MILLION = PERCENT_PER_THOUSAND * (1000 + VAT_PER_THOUSAND);
const FLAT_WITH_VAT = (FLAT_KOBO * (1000 + VAT_PER_THOUSAND)) / 1000;
const CAP_WITH_VAT = (CAP_KOBO * (1000 + VAT_PER_THOUSAND)) / 1000;
const KEEP_PER_MILLION = 1_000_000 - RATE_PER_MILLION;

/** What Paystack is asked to charge so that `kobo` reaches the committee. */
export function withPaystackFee(kobo: number): number {
	const grossed = Math.ceil(((kobo + FLAT_WITH_VAT) * 1_000_000) / KEEP_PER_MILLION);
	return Math.min(Math.ceil(grossed / 100) * 100, kobo + CAP_WITH_VAT);
}

/** The fee alone, for showing beside the price. */
export function paystackFee(kobo: number): number {
	return withPaystackFee(kobo) - kobo;
}

/**
 * `withPaystackFee` as SQL over an integer kobo expression, for the statement
 * that records a payment attempt. SQLite divides integers by truncating, so
 * each `(x + d - 1) / d` rounds up as `Math.ceil` does; the CAST keeps a
 * bound number (which D1 may pass as a float) in integer arithmetic.
 */
export function withPaystackFeeSql(kobo: string): string {
	const k = `CAST((${kobo}) AS INTEGER)`;
	return `MIN((((${k} + ${FLAT_WITH_VAT}) * 1000000 + ${KEEP_PER_MILLION - 1}) / ${KEEP_PER_MILLION} + 99) / 100 * 100, ${k} + ${CAP_WITH_VAT})`;
}
