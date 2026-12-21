import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { lagosDateValue } from "../../lib/lagos-time";
import { roomListCsv } from "../../lib/rooms/room-list";

export const prerender = false;

/** The room list for the hotel as a CSV download. Admin only, by the middleware's `/admin` guard. */
export const GET: APIRoute = async () => {
	const csv = await roomListCsv(env.DB);
	return new Response(csv, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="fit-africa-fest-rooms-${lagosDateValue(Date.now())}.csv"`,
			"X-Content-Type-Options": "nosniff",
		},
	});
};
