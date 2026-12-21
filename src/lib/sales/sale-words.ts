import { lagosTime } from "../lagos-time";
import { naira } from "../money";
import type { Sale } from "./assisted-sale";

type SaleFacts = Pick<Sale, "channel" | "payment" | "amountKobo" | "paidAt"> & { committee?: string | null };

/** The Sale page's "Paid by" fact: an online Registration was paid through Paystack, not to a Rep. */
export function paidByWords(sale: Pick<Sale, "channel" | "payment"> & { committee?: string | null }): string {
	if (sale.channel === "online") return "Paystack (online)";
	// Stored as cash at ₦0 only because the database allows no other method (ADR 0008).
	if (sale.committee) return "Nothing: a Committee Guest";
	return sale.payment === "transfer" ? "Transfer" : "Cash";
}

/**
 * The line under the Sale page heading. Only the Rep arriving straight from
 * Record sale is told what they now owe; every later visit, an Admin's, and
 * an online sale get the plain facts, since a Handover may have settled it.
 */
export function saleSummary(sale: SaleFacts, { justRecorded }: { justRecorded: boolean }): string {
	const amount = naira(sale.amountKobo);
	if (sale.committee) return `Committee Guest of ${sale.committee}, issued free${sale.paidAt === null ? "" : `, ${lagosTime(sale.paidAt)}`}.`;
	if (justRecorded && sale.channel === "assisted") return `Sale recorded. You now owe ${amount} more until you hand it over.`;
	const how = sale.channel === "online" ? "online" : sale.payment === "transfer" ? "by transfer" : "in cash";
	return `Sold for ${amount} ${how}${sale.paidAt === null ? "" : `, ${lagosTime(sale.paidAt)}`}.`;
}
