import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { lagosDateValue } from "../../lib/lagos-time";
import { promotersCsv } from "../../lib/promoters/report";

export const prerender = false;

/** Every Promoter and its totals as a CSV download (docs/specs/promoter-codes.md). Admin only, by the middleware's `/admin` guard. */
export const GET: APIRoute = async () => {
	const now = Date.now();
	return new Response(await promotersCsv(env.DB, now), {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="fit-africa-fest-promoters-${lagosDateValue(now)}.csv"`,
			"X-Content-Type-Options": "nosniff",
		},
	});
};
