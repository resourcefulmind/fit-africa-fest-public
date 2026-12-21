// A stand-in for Paystack's API (https://api.paystack.co) for Worker tests:
// no keys exist yet, and tests must never reach the real service.
import type { PaystackConfig } from "../../src/lib/online/paystack";

export const TEST_SECRET = "sk_test_fake_key_for_tests_only";

export interface FakeTransaction {
	status: string;
	amount: number;
	currency: string;
	reference: string;
	channel?: string;
	id?: number;
	fees?: number;
}

export interface FakePaystack {
	config: PaystackConfig;
	calls: { method: string; url: string; body: unknown; auth: string | null }[];
	/** What verify answers per reference; unknown references get Paystack's 400. */
	transactions: Map<string, FakeTransaction>;
	/** When set, every call answers this (an outage, a refusal). */
	failWith: Response | "network" | null;
}

export function fakePaystack(): FakePaystack {
	const fake: FakePaystack = {
		calls: [],
		transactions: new Map(),
		failWith: null,
		config: { secretKey: TEST_SECRET },
	};
	fake.config.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		const headers = new Headers(init?.headers);
		const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
		fake.calls.push({ method: init?.method ?? "GET", url, body, auth: headers.get("Authorization") });
		if (fake.failWith === "network") throw new TypeError("fetch failed");
		if (fake.failWith) return fake.failWith.clone();

		const path = new URL(url).pathname;
		if (path === "/transaction/initialize") {
			return Response.json({
				status: true,
				message: "Authorization URL created",
				data: {
					authorization_url: `https://checkout.paystack.com/${body.reference}`,
					access_code: `ac_${body.reference}`,
					reference: body.reference,
				},
			});
		}
		const verify = /^\/transaction\/verify\/(.+)$/.exec(path);
		if (verify) {
			const reference = decodeURIComponent(verify[1]);
			const tx = fake.transactions.get(reference);
			if (!tx) return Response.json({ status: false, message: "Transaction reference not found" }, { status: 400 });
			return Response.json({
				status: true,
				message: "Verification successful",
				data: { id: 4099260516, channel: "card", fees: 100000, customer: { email: "someone@example.test" }, ...tx },
			});
		}
		return new Response("not found", { status: 404 });
	}) as typeof fetch;
	return fake;
}

/** Paystack's own webhook signature: hex HMAC-SHA512 of the raw body, keyed with the secret key. */
export async function sign(body: string, secret = TEST_SECRET): Promise<string> {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
	const mac = await crypto.subtle.sign("HMAC", key, enc.encode(body));
	return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
