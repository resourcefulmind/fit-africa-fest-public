import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { paystackFrom } from "../../../lib/online/paystack";
import { handlePaystackWebhook } from "../../../lib/online/webhook";

export const prerender = false;

/**
 * Paystack's webhook. Set this URL in the Paystack dashboard, per mode
 * (Settings > API Keys & Webhooks): docs/deploy.md, Paystack.
 */
export const POST: APIRoute = ({ request }) =>
	handlePaystackWebhook(request, { db: env.DB, paystack: paystackFrom(env), now: Date.now() });
