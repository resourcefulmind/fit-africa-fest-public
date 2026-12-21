import { describe, expect, it } from "vitest";
import { TURNSTILE_TEST_SECRET, verifyTurnstile } from "../../src/lib/turnstile";

const PROD_SECRET = "not-a-real-turnstile-secret";

/** A stand-in for Cloudflare's siteverify endpoint that records what it was sent. */
function siteverify(reply: Record<string, unknown> | Response) {
	const calls: { url: string; body: FormData }[] = [];
	const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), body: init?.body as FormData });
		return reply instanceof Response ? reply : Response.json(reply);
	};
	return { calls, fetcher: fetcher as typeof fetch };
}

const expected = { action: "partners", hostnames: ["fitafricafest.com"] };

describe("verifyTurnstile", () => {
	it("passes a token Cloudflare accepts for this site and action, sending the secret, token and visitor IP", async () => {
		const { calls, fetcher } = siteverify({ success: true, hostname: "fitafricafest.com", action: "partners", "error-codes": [] });

		const result = await verifyTurnstile("token-1", { secret: PROD_SECRET, remoteIp: "102.89.1.1", expected, fetch: fetcher });

		expect(result).toEqual({ ok: true });
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
		expect(calls[0].body.get("secret")).toBe(PROD_SECRET);
		expect(calls[0].body.get("response")).toBe("token-1");
		expect(calls[0].body.get("remoteip")).toBe("102.89.1.1");
	});

	it("refuses without asking Cloudflare when the token is missing or longer than 2048 characters", async () => {
		const { calls, fetcher } = siteverify({ success: true });

		expect(await verifyTurnstile(null, { secret: PROD_SECRET, expected, fetch: fetcher })).toEqual({ ok: false, reason: "missing-token" });
		expect(await verifyTurnstile("", { secret: PROD_SECRET, expected, fetch: fetcher })).toEqual({ ok: false, reason: "missing-token" });
		expect(await verifyTurnstile("x".repeat(2049), { secret: PROD_SECRET, expected, fetch: fetcher })).toEqual({ ok: false, reason: "missing-token" });
		expect(calls).toHaveLength(0);
	});

	it("fails closed when no secret is configured", async () => {
		const { calls, fetcher } = siteverify({ success: true });

		expect(await verifyTurnstile("token-1", { secret: undefined, expected, fetch: fetcher })).toEqual({ ok: false, reason: "not-configured" });
		expect(calls).toHaveLength(0);
	});

	it("refuses a token Cloudflare rejects", async () => {
		const { fetcher } = siteverify({ success: false, "error-codes": ["timeout-or-duplicate"] });

		expect(await verifyTurnstile("token-1", { secret: PROD_SECRET, expected, fetch: fetcher })).toEqual({ ok: false, reason: "rejected" });
	});

	it("refuses a valid token minted on another site or for another form", async () => {
		const elsewhere = siteverify({ success: true, hostname: "evil.example", action: "partners", "error-codes": [] });
		const otherForm = siteverify({ success: true, hostname: "fitafricafest.com", action: "register", "error-codes": [] });

		expect(await verifyTurnstile("t", { secret: PROD_SECRET, expected, fetch: elsewhere.fetcher })).toEqual({ ok: false, reason: "rejected" });
		expect(await verifyTurnstile("t", { secret: PROD_SECRET, expected, fetch: otherForm.fetcher })).toEqual({ ok: false, reason: "rejected" });
	});

	it("accepts any subdomain of an allowed hostname, as Cloudflare's widget does", async () => {
		const { fetcher } = siteverify({ success: true, hostname: "ticket-14.fit-africa-fest-staging.example.workers.dev", action: "partners", "error-codes": [] });

		const result = await verifyTurnstile("t", {
			secret: PROD_SECRET,
			expected: { action: "partners", hostnames: ["example.workers.dev"] },
			fetch: fetcher,
		});

		expect(result).toEqual({ ok: true });
	});

	it("skips the hostname and action checks under Cloudflare's always-pass test secret, whose replies carry placeholders", async () => {
		const { fetcher } = siteverify({ success: true, hostname: "example.com", action: "", "error-codes": [] });

		expect(await verifyTurnstile("XXXX.DUMMY.TOKEN.XXXX", { secret: TURNSTILE_TEST_SECRET, expected, fetch: fetcher })).toEqual({ ok: true });
	});

	it("refuses when siteverify is unreachable or answers with an error", async () => {
		const down = siteverify(new Response("Bad gateway", { status: 502 }));
		const throwing = (async () => {
			throw new TypeError("network down");
		}) as typeof fetch;

		expect(await verifyTurnstile("t", { secret: PROD_SECRET, expected, fetch: down.fetcher })).toEqual({ ok: false, reason: "unavailable" });
		expect(await verifyTurnstile("t", { secret: PROD_SECRET, expected, fetch: throwing })).toEqual({ ok: false, reason: "unavailable" });
	});
});
