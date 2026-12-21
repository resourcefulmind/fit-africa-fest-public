import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { linkOrigin } from "../lib/auth/link-origin";
import { calendarEvent, ICS_HEADERS, icsFile, programmeSpan } from "../lib/calendar";
import { PUBLIC_PAGE_CACHE } from "../lib/edge-cache";

export const prerender = false;

/** The day as a calendar file, for "Add to calendar" on the public pages. Kept at the edge like them. */
export const GET: APIRoute = async ({ url }) => {
	const event = calendarEvent(await programmeSpan(env.DB), linkOrigin(env.SITE_URL, url));
	return new Response(icsFile(event, Date.now()), {
		headers: { ...ICS_HEADERS, "Cache-Control": PUBLIC_PAGE_CACHE, "X-Content-Type-Options": "nosniff" },
	});
};
