/**
 * Meta's WhatsApp Cloud API, called with plain `fetch` (#16). Four values come
 * from Meta and live as Worker secrets (docs/deploy.md, WhatsApp): the access
 * token, the phone number id, the app secret that signs webhooks, and a verify
 * token of our own for the webhook handshake. Until the first two are set,
 * nothing is sent and WhatsApp messages wait in the outbox.
 */

/** The Graph API version in every call, pinned (v26.0, July 2026). */
export const GRAPH_VERSION = "v26.0";
const GRAPH = "https://graph.facebook.com";

/**
 * The utility templates submitted to Meta (docs/whatsapp.md): named parameters,
 * language English (`en`, not English US), and a "View your ticket" URL button
 * to `https://fitafricafest.com/t/{{ticket_code}}`.
 */
export const TEMPLATES = {
	/** "Hi {{first_name}}, your Fit Africa Fest ticket is ready. …" */
	guest: "ticket_ready",
	/** "Hi {{first_name}}, {{guest_name}} has added you as their Plus-One for Fit Africa Fest. …" */
	plusOne: "plus_one_ticket_ready",
	/** "Hi {{first_name}}, your free Fit Africa Fest Sweat Pass (Morning Aerobics) is ready. …" */
	sweat: "sweat_pass_ready",
} as const;
export const TEMPLATE_LANGUAGE = "en";

export interface WhatsappConfig {
	token: string;
	phoneNumberId: string;
	fetch?: typeof fetch;
}

/** The sending config, or null while the token or phone number id is unset. */
export function whatsappFrom(env: { WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_NUMBER_ID?: string }): WhatsappConfig | null {
	const token = env.WHATSAPP_TOKEN?.trim();
	const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
	return token && phoneNumberId ? { token, phoneNumberId } : null;
}

export type SendOutcome =
	| { ok: true; id: string }
	/**
	 * `hold`: Meta cannot send for us yet (no approved template, a paused
	 * template, the account's payment method, the token): every waiting
	 * message waits an hour, and no attempt is counted.
	 * `retry`: this message, later (throttling, Meta or network trouble).
	 * `fatal`: never (not on WhatsApp, a bad number or a bad request).
	 */
	| { ok: false; kind: "hold" | "retry" | "fatal"; error: string };

/** A Ticket template message: named body parameters and the Ticket code as the button's named URL variable. */
export interface TemplateMessage {
	to: string;
	template: string;
	body: Record<string, string>;
	/** The button URL's `{{ticket_code}}`. */
	ticketCode: string;
}

export function sendTemplate(config: WhatsappConfig, message: TemplateMessage): Promise<SendOutcome> {
	return post(config, {
		messaging_product: "whatsapp",
		recipient_type: "individual",
		to: message.to,
		type: "template",
		template: {
			name: message.template,
			language: { code: TEMPLATE_LANGUAGE },
			components: [
				{
					type: "body",
					parameters: Object.entries(message.body).map(([name, text]) => ({ type: "text", parameter_name: name, text })),
				},
				{
					type: "button",
					sub_type: "url",
					index: "0",
					parameters: [{ type: "text", parameter_name: "ticket_code", text: message.ticketCode }],
				},
			],
		},
	});
}

/** A plain text reply, allowed inside the 24 hours after someone writes to us. */
export function sendText(config: WhatsappConfig, to: string, body: string): Promise<SendOutcome> {
	return post(config, { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body, preview_url: false } });
}

async function post(config: WhatsappConfig, payload: unknown): Promise<SendOutcome> {
	let response: Response;
	try {
		response = await (config.fetch ?? fetch)(`${GRAPH}/${GRAPH_VERSION}/${config.phoneNumberId}/messages`, {
			method: "POST",
			headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		});
	} catch (error) {
		return { ok: false, kind: "retry", error: `network: ${String(error)}`.slice(0, 200) };
	}
	const reply = (await response.json().catch(() => ({}))) as {
		messages?: { id?: string }[];
		error?: { code?: number; message?: string; error_data?: { details?: string } };
	};
	const id = reply.messages?.[0]?.id;
	if (response.ok && id) return { ok: true, id };
	const code = reply.error?.code;
	const detail = reply.error?.error_data?.details ?? reply.error?.message ?? "no message";
	return { ok: false, kind: classify(code, response.status), error: `${code ?? response.status} ${detail}`.slice(0, 200) };
}

/** Error codes that mean Meta cannot send for us yet, whoever the message is for. */
const HOLD_CODES = new Set([
	0, // authentication
	3, // the app lacks the WhatsApp capability
	10, // permission denied
	190, // access token expired or invalid
	131031, // business account locked
	131042, // payment method problem
	131048, // spam limit on the number
	131057, // account in maintenance mode
	132000, // template parameters do not match the template
	132001, // template does not exist, or not in this language yet (not approved)
	132007, // template format character policy violated
	132015, // template paused for low quality
	132016, // template disabled
	133010, // phone number not registered with the Cloud API
]);

/** Error codes worth trying again later for this message. */
const RETRY_CODES = new Set([
	1, // unknown
	2, // service unavailable
	4, // app rate limit
	80007, // business account rate limit
	130429, // throughput limit
	131000, // unknown
	131016, // service overloaded
	131049, // held back for ecosystem engagement
	131056, // too many messages to this person
	133004, // server unavailable
]);

function classify(code: number | undefined, status: number): "hold" | "retry" | "fatal" {
	if (code !== undefined && HOLD_CODES.has(code)) return "hold";
	if (code !== undefined && RETRY_CODES.has(code)) return "retry";
	if (status >= 500 || status === 429 || code === undefined) return "retry";
	return "fatal";
}

/**
 * Meta's webhook signature: `X-Hub-Signature-256: sha256=<hex>`, an HMAC-SHA256
 * of the raw body with the app secret, compared in constant time.
 */
export async function signatureValid(appSecret: string, rawBody: string, header: string | null): Promise<boolean> {
	const signature = header?.trim().toLowerCase();
	if (!signature?.startsWith("sha256=")) return false;
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
	const want = enc.encode([...mac].map((b) => b.toString(16).padStart(2, "0")).join(""));
	const got = enc.encode(signature.slice("sha256=".length));
	if (got.byteLength !== want.byteLength) return false;
	return (crypto.subtle as WorkersSubtle).timingSafeEqual(got, want);
}

/** `timingSafeEqual` is a Workers extension; the DOM types `astro check` uses do not know it. */
type WorkersSubtle = SubtleCrypto & { timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean };
