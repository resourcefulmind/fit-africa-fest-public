import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { guestListCsv } from "../../lib/admin/guest-list";
import { lagosDateValue } from "../../lib/lagos-time";

export const prerender = false;

/** The guest list as a CSV download. Admin only, by the middleware's `/admin` guard. */
export const GET: APIRoute = async () => {
	const csv = await guestListCsv(env.DB);
	return new Response(csv, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="fit-africa-fest-guests-${lagosDateValue(Date.now())}.csv"`,
			"X-Content-Type-Options": "nosniff",
		},
	});
};
