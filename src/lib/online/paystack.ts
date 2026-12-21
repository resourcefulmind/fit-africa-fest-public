/**
 * Paystack's API, server side only (build notes `paystack.md`). The secret
 * key authenticates every call and keys the webhook signature; it never
 * reaches the browser, and the redirect flow needs no public key.
 */

export const PAYSTACK_API = "https://api.paystack.co";

export interface PaystackConfig {
	/** `PAYSTACK_SECRET_KEY`: `sk_test_…` on staging, `sk_live_…` on production. */
	secretKey: string;
	fetch?: typeof fetch;
	/** Only for tests that run a fake Paystack on this machine. */
	apiBase?: string;
}

/**
 * Paystack settings from the Worker's environment, or null while
 * `PAYSTACK_SECRET_KEY` is unset (online checkout is then off).
 * `PAYSTACK_API_BASE` lets the e2e suite point at a local fake; it is honoured
 * only for a loopback address, so no deployed Worker can be redirected.
 */
export function paystackFrom(env: { PAYSTACK_SECRET_KEY?: string; PAYSTACK_API_BASE?: string }): PaystackConfig | null {
	const secretKey = env.PAYSTACK_SECRET_KEY?.trim();
	if (!secretKey) return null;
	const base = env.PAYSTACK_API_BASE?.trim();
	const loopback = base ? /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base) : false;
	return loopback ? { secretKey, apiBase: base } : { secretKey };
}

/**
 * The email Paystack is given for a Guest: theirs, or for a Guest who gave
 * none (Assisted Sales) a placeholder from their phone digits, which Paystack
 * endorses (build notes `paystack.md`). Paystack's receipt to a placeholder
 * goes nowhere unless an Email Routing rule catches it.
 */
export function paystackEmail(email: string | null, phone: string): string {
	return email ?? `${phone}${PLACEHOLDER_EMAIL_SUFFIX}`;
}

const PLACEHOLDER_EMAIL_SUFFIX = "@fitafricafest.com";

/** SQL, true when the email expression `email` is one of our placeholders. */
export function placeholderEmailSql(email: string): string {
	return `(${email} GLOB '[0-9]*${PLACEHOLDER_EMAIL_SUFFIX}')`;
}

/** What Paystack's initialise call answers with, or why there is no Checkout. */
export type InitialiseResult = { ok: true; authorizationUrl: string } | { ok: false; message: string };

export interface InitialiseRequest {
	email: string;
	amountKobo: number;
	reference: string;
	callbackUrl: string;
	metadata: Record<string, unknown>;
}

/** `POST /transaction/initialize`. `channels` is left out so the dashboard decides (OPay is not a channel value). */
export async function initialiseTransaction(config: PaystackConfig, req: InitialiseRequest): Promise<InitialiseResult> {
	try {
		const response = await call(config, "/transaction/initialize", {
			method: "POST",
			body: JSON.stringify({
				email: req.email,
				amount: req.amountKobo,
				currency: "NGN",
				reference: req.reference,
				callback_url: req.callbackUrl,
				metadata: req.metadata,
			}),
		});
		const reply = (await response.json().catch(() => null)) as {
			status?: boolean;
			message?: string;
			data?: { authorization_url?: string };
		} | null;
		const url = reply?.data?.authorization_url;
		if (!response.ok || reply?.status !== true || typeof url !== "string") {
			return { ok: false, message: `${response.status} ${reply?.message ?? "no message"}` };
		}
		return { ok: true, authorizationUrl: url };
	} catch (error) {
		return { ok: false, message: String(error) };
	}
}

/** A transaction as Paystack's verify API describes it. */
export interface VerifiedTransaction {
	status: string;
	reference: string;
	amount: number;
	currency: string;
	channel: string | null;
	/** Kept as text: Paystack says it can pass 2^53. */
	id: string | null;
	fees: number | null;
	/** The whole `data` object, as sent. */
	raw: Record<string, unknown>;
}

export type VerifyResult =
	| { ok: true; transaction: VerifiedTransaction }
	/** Paystack has no transaction with this reference. */
	| { ok: false; reason: "not-found" }
	/** Paystack could not answer (outage, timeout, bad key): try again later. */
	| { ok: false; reason: "unavailable"; message: string };

/** `GET /transaction/verify/:reference`. Top-level `status` only says the call worked; `data.status` is the payment's. */
export async function verifyTransaction(config: PaystackConfig, reference: string): Promise<VerifyResult> {
	let response: Response;
	try {
		response = await call(config, `/transaction/verify/${encodeURIComponent(reference)}`, { method: "GET" });
	} catch (error) {
		return { ok: false, reason: "unavailable", message: String(error) };
	}
	const reply = (await response.json().catch(() => null)) as { status?: boolean; message?: string; data?: unknown } | null;
	if (response.status === 400 || response.status === 404) return { ok: false, reason: "not-found" };
	const data = reply?.data;
	if (!response.ok || reply?.status !== true || typeof data !== "object" || data === null) {
		return { ok: false, reason: "unavailable", message: `${response.status} ${reply?.message ?? "no message"}` };
	}
	const d = data as Record<string, unknown>;
	return {
		ok: true,
		transaction: {
			status: String(d.status ?? ""),
			reference: String(d.reference ?? ""),
			amount: typeof d.amount === "number" ? d.amount : Number.NaN,
			currency: String(d.currency ?? ""),
			channel: typeof d.channel === "string" ? d.channel : null,
			id: d.id === undefined || d.id === null ? null : String(d.id),
			fees: typeof d.fees === "number" ? d.fees : null,
			raw: d,
		},
	};
}

/**
 * True when `signature` (the `x-paystack-signature` header) is the hex
 * HMAC-SHA512 of exactly these raw body bytes under the secret key. Check it
 * before parsing anything; compared in constant time.
 */
export async function signatureValid(secretKey: string, rawBody: string, signature: string | null): Promise<boolean> {
	if (!signature) return false;
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey("raw", enc.encode(secretKey), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
	const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
	const want = enc.encode([...mac].map((b) => b.toString(16).padStart(2, "0")).join(""));
	const got = enc.encode(signature.trim().toLowerCase());
	if (got.byteLength !== want.byteLength) return false;
	return (crypto.subtle as WorkersSubtle).timingSafeEqual(got, want);
}

/** `timingSafeEqual` is a Workers extension; the DOM types `astro check` uses do not know it. */
type WorkersSubtle = SubtleCrypto & { timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean };

function call(config: PaystackConfig, path: string, init: RequestInit): Promise<Response> {
	return (config.fetch ?? fetch)(`${config.apiBase ?? PAYSTACK_API}${path}`, {
		...init,
		headers: { Authorization: `Bearer ${config.secretKey}`, "Content-Type": "application/json" },
	});
}
