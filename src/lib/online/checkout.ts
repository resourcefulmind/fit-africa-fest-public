import { checkCode, discountKobo } from "../promoters/promoters";
import { placesLeft } from "../sales/places";
import { getSettings } from "../settings";
import { withPaystackFeeSql } from "./fee";
import { initialiseTransaction, type PaystackConfig } from "./paystack";
import { pastTakingsLimit } from "./takings";

export type CheckoutAvailability =
	| { open: true }
	/** `PAYSTACK_SECRET_KEY` or the Turnstile keys are not set on this Worker. */
	| { open: false; reason: "not-configured" }
	| { open: false; reason: "not-open-yet"; opensAt: number }
	| { open: false; reason: "sold-out" }
	/** Online Takings plus one more ticket would pass the Paystack Starter limit (ADR 0003). */
	| { open: false; reason: "takings-limit" };

/**
 * Whether the Register page offers online checkout now. When it does not,
 * the page says to contact a Rep, and Assisted Sales carry on regardless.
 * Display only: `createHold` decides Places again in its own write.
 */
export async function checkoutAvailability(
	db: D1Database,
	configured: { paystack: boolean; botCheck: boolean },
	now: number,
	/** A Promoter Code the Guest brought: near the limit, its discounted price may still fit. */
	code?: string | null,
): Promise<CheckoutAvailability> {
	const settings = await getSettings(db);
	// Before sales open, Guests are told when, even while the Paystack key is still to be set.
	if (now < settings.salesOpenAt) return { open: false, reason: "not-open-yet", opensAt: settings.salesOpenAt };
	if (!configured.paystack || !configured.botCheck) return { open: false, reason: "not-configured" };
	if ((await placesLeft(db, now)) < 1) return { open: false, reason: "sold-out" };
	if (await pastTakingsLimit(db, settings.priceKobo, now)) {
		const applied = code ? await checkCode(db, code, now) : null;
		const discounted = applied?.ok ? settings.priceKobo - discountKobo(settings.priceKobo, applied.percent) : null;
		if (discounted === null || (await pastTakingsLimit(db, discounted, now))) return { open: false, reason: "takings-limit" };
	}
	return { open: true };
}

// What a payment attempt is for, from the Registration `r`: its amount due,
// or for a Squad Lead the whole Squad's (no other row has that `squad_id`
// outside a Squad, so the sum is NULL there).
const DUE = `COALESCE((SELECT SUM(m.amount_due) FROM registrations m WHERE m.squad_id = r.squad_id), r.amount_due)`;

export type StartPaymentResult =
	| { ok: true; reference: string; authorizationUrl: string }
	/** No live Hold: unknown, already paid, or its 30 minutes are up. */
	| { ok: false; reason: "not-held" }
	/** Paystack refused or could not be reached; the Hold has been released. */
	| { ok: false; reason: "unavailable" };

/**
 * Opens a Paystack Checkout for a live Hold. Paystack accepts a reference
 * once, so each attempt gets its own, `ffa-<registration id>-<attempt>`,
 * numbered in the same statement that checks the Hold is still live; the
 * Registration id travels in metadata and the attempt is recorded in
 * `payment_attempts`, where the webhook finds it, with Paystack's fee added
 * to the amount due (`fee.ts`). If Paystack gives no
 * Checkout, the Hold is released at once so its Places are not stuck.
 *
 * A Squad pays through its Squad Lead's Registration (docs/specs/squads.md):
 * the attempt asks for the five members' Squad shares together plus one fee,
 * worked out in the statement from their `amount_due` values, and a Checkout
 * that fails releases all five. The other members have no payment of their
 * own, so none is ever started on one.
 */
export async function startPayment(
	db: D1Database,
	paystack: PaystackConfig,
	registrationId: string,
	origin: string,
	now: number,
): Promise<StartPaymentResult> {
	const [bumped, recorded] = await db.batch<{ attempt: number; email: string; squadId: string | null }>([
		db
			.prepare(
				`UPDATE registrations SET payment_attempts = payment_attempts + 1
				  WHERE id = ?1 AND status = 'held' AND channel = 'online' AND hold_expires_at > ?2
				    AND (squad_id IS NULL OR id = (SELECT lead_registration_id FROM squads WHERE id = squad_id))
				 RETURNING payment_attempts AS attempt, guest_email AS email, squad_id AS squadId`,
			)
			.bind(registrationId, now),
		db
			.prepare(
				`INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, fee_kobo, created_at)
				 SELECT 'ffa-' || r.id || '-' || r.payment_attempts, r.id, r.payment_attempts,
				        ${withPaystackFeeSql(DUE)}, ${withPaystackFeeSql(DUE)} - ${DUE}, ?2
				   FROM registrations r
				  WHERE r.id = ?1 AND changes() > 0
				 RETURNING reference, amount_kobo AS amountKobo`,
			)
			.bind(registrationId, now),
	]);
	const row = bumped.results[0];
	const attempt = recorded.results[0] as unknown as { reference: string; amountKobo: number } | undefined;
	if (row === undefined || attempt === undefined) return { ok: false, reason: "not-held" };
	const { reference, amountKobo } = attempt;

	const result = await initialiseTransaction(paystack, {
		email: row.email,
		amountKobo,
		reference,
		callbackUrl: `${origin}/register/done`,
		metadata: {
			registration_id: registrationId,
			// A Squad Lead comes back with the reference, so `/squad` can let the Squad's name and Places go and refill the form.
			cancel_action: row.squadId === null ? `${origin}/register?cancelled=1` : `${origin}/squad?cancelled=1&ref=${encodeURIComponent(reference)}`,
			custom_fields: [{ display_name: "Booking reference", variable_name: "registration_id", value: registrationId }],
		},
	});

	if (!result.ok) {
		console.error("paystack initialise", reference, result.message);
		await db
			.prepare(`UPDATE registrations SET status = 'expired' WHERE (id = ?1 OR squad_id = ?2) AND status = 'held'`)
			.bind(registrationId, row.squadId)
			.run();
		return { ok: false, reason: "unavailable" };
	}

	await db
		.prepare(`UPDATE payment_attempts SET authorization_url = ?2 WHERE reference = ?1`)
		.bind(reference, result.authorizationUrl)
		.run();
	return { ok: true, reference, authorizationUrl: result.authorizationUrl };
}
