import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { linkOrigin } from "../../../lib/auth/link-origin";
import { paystackFrom } from "../../../lib/online/paystack";
import { registrationStatus } from "../../../lib/online/status";
import { ticketUrl } from "../../../lib/sales/whatsapp";

export const prerender = false;

/**
 * What `/register/done` polls: the Registration behind a Paystack reference
 * and, once paid, its Tickets. The reference is unguessable and only the
 * Guest's own browser has it, so it is treated like a Ticket link: never
 * cached, never indexed.
 */
export const GET: APIRoute = async ({ url }) => {
	const reference = url.searchParams.get("ref") ?? "";
	const status = await registrationStatus(env.DB, paystackFrom(env), reference, Date.now());
	const origin = linkOrigin(env.SITE_URL, url);
	return Response.json(
		{
			state: status.state,
			tickets: status.tickets.map((t) => ({ kind: t.kind, name: t.name, url: ticketUrl(origin, t.code) })),
		},
		{
			status: status.state === "unknown" ? 404 : 200,
			headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" },
		},
	);
};
