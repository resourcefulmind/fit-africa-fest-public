import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { whatsappFrom } from "../../../lib/whatsapp/cloud-api";
import { handleWhatsappEvents, verifySubscription } from "../../../lib/whatsapp/webhook";

export const prerender = false;

/**
 * Meta's WhatsApp webhook. Set this URL and `WHATSAPP_VERIFY_TOKEN` in the
 * Meta app (WhatsApp > Configuration), subscribed to `messages`: docs/whatsapp.md.
 */
export const GET: APIRoute = ({ url }) => verifySubscription(url, env.WHATSAPP_VERIFY_TOKEN);

export const POST: APIRoute = ({ request }) =>
	handleWhatsappEvents(request, { db: env.DB, appSecret: env.WHATSAPP_APP_SECRET, whatsapp: whatsappFrom(env), now: Date.now() });
