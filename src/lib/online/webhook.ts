import { confirmPayment } from "./confirm";
import { signatureValid, type PaystackConfig } from "./paystack";

export interface WebhookDeps {
	db: D1Database;
	/** Null while `PAYSTACK_SECRET_KEY` is unset. */
	paystack: PaystackConfig | null;
	now: number;
}

const text = (body: string, status: number) =>
	new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * Paystack's webhook (`POST /api/paystack/webhook`). The `x-paystack-signature`
 * HMAC is checked over the raw body before anything is parsed; then the event
 * only names a reference, and `confirmPayment` asks Paystack's verify API what
 * actually happened, so a forged or edited event cannot mint a Ticket.
 *
 * Paystack retries anything but 200, so: 200 for everything settled (paid,
 * refused, not ours, replays), 503 only when verify could not answer, which
 * makes Paystack deliver again later.
 */
export async function handlePaystackWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
	if (deps.paystack === null) return text("Paystack is not configured", 503);
	const raw = await request.text();
	if (!(await signatureValid(deps.paystack.secretKey, raw, request.headers.get("x-paystack-signature")))) {
		return text("Bad signature", 401);
	}

	let event: { event?: unknown; data?: { reference?: unknown } };
	try {
		event = JSON.parse(raw);
	} catch {
		return text("Bad request", 400);
	}
	if (event.event !== "charge.success") return text("Ignored", 200);
	const reference = event.data?.reference;
	if (typeof reference !== "string" || reference.length === 0 || reference.length > 100) return text("Bad request", 400);

	const result = await confirmPayment(deps.db, deps.paystack, reference, deps.now);
	if (result.outcome === "unavailable") return text("Try again", 503);
	if (result.outcome === "mismatch") console.error("paystack webhook: payment does not match", reference);
	return text("OK", 200);
}
