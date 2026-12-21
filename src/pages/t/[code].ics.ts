import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { linkOrigin } from "../../lib/auth/link-origin";
import { calendarEvent, ICS_HEADERS, icsFile, programmeSpan } from "../../lib/calendar";
import { THE_SWEAT } from "../../lib/event";
import { ticketByCode } from "../../lib/sales/tickets";
import { sweatPassByCode } from "../../lib/sweat/passes";
import { ticketUrl } from "../../lib/sales/whatsapp";

export const prerender = false;

// It carries the Ticket link, so it is private like the Ticket page.
const PRIVATE_HEADERS = {
	"Cache-Control": "no-store",
	"Referrer-Policy": "no-referrer",
	"X-Robots-Tag": "noindex, nofollow",
	"X-Content-Type-Options": "nosniff",
};

/** The day as a calendar file that links this Ticket, for "Add to calendar" on the Ticket page; for a Sweat Pass, The Sweat alone. */
export const GET: APIRoute = async ({ params, url }) => {
	const [ticket, span] = await Promise.all([ticketByCode(env.DB, params.code ?? ""), programmeSpan(env.DB)]);
	const pass = ticket === null ? await sweatPassByCode(env.DB, params.code ?? "") : null;
	if (ticket === null && pass === null) {
		return new Response("We could not find that ticket. Check the link you were sent.", {
			status: 404,
			headers: { ...PRIVATE_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
		});
	}
	const origin = linkOrigin(env.SITE_URL, url);
	const code = (ticket ?? pass)!.code;
	const event = calendarEvent(pass ? { first: THE_SWEAT.accreditationAt, last: THE_SWEAT.endsAt } : span, origin, ticketUrl(origin, code));
	return new Response(icsFile(event, Date.now()), { headers: { ...ICS_HEADERS, ...PRIVATE_HEADERS } });
};
