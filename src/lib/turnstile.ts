/**
 * Server-side Cloudflare Turnstile check (spec: Decisions > Bot protection).
 * The widget alone protects nothing: every form that uses it posts its token
 * here before anything is written.
 */

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare's documented test secret: always passes, on any host, with the dummy token. */
export const TURNSTILE_TEST_SECRET = "1x0000000000000000000000000000000AA";

/** Test secrets (always pass, always fail, already spent) answer with placeholder hostname and action. */
const isTestSecret = (secret: string) => /^[123]x0+AA$/.test(secret);

export type TurnstileResult =
	| { ok: true }
	| { ok: false; reason: "missing-token" | "not-configured" | "rejected" | "unavailable" };

export interface TurnstileCheck {
	/** `TURNSTILE_SECRET_KEY`; undefined fails closed. */
	secret: string | undefined;
	/** The visitor's `CF-Connecting-IP`, when there is one. */
	remoteIp?: string | null;
	/** The widget's `data-action`, and the hostnames (each covering its subdomains) the token may come from. */
	expected: { action: string; hostnames: readonly string[] };
	fetch?: typeof fetch;
}

interface Siteverify {
	success: boolean;
	hostname?: string;
	action?: string;
	"error-codes"?: string[];
}

/** Asks Cloudflare whether `token` is a fresh, unspent Turnstile token for this site and form. */
export async function verifyTurnstile(token: string | null, check: TurnstileCheck): Promise<TurnstileResult> {
	if (!token || token.length > 2048) return { ok: false, reason: "missing-token" };
	if (!check.secret) return { ok: false, reason: "not-configured" };

	const body = new FormData();
	body.append("secret", check.secret);
	body.append("response", token);
	if (check.remoteIp) body.append("remoteip", check.remoteIp);

	let reply: Siteverify;
	try {
		const response = await (check.fetch ?? fetch)(SITEVERIFY, { method: "POST", body });
		if (!response.ok) return { ok: false, reason: "unavailable" };
		reply = await response.json();
	} catch {
		return { ok: false, reason: "unavailable" };
	}

	if (!reply.success) return { ok: false, reason: "rejected" };
	if (!isTestSecret(check.secret)) {
		const host = reply.hostname ?? "";
		const allowed = check.expected.hostnames.some((h) => host === h || host.endsWith(`.${h}`));
		if (!allowed || reply.action !== check.expected.action) return { ok: false, reason: "rejected" };
	}
	return { ok: true };
}
