import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { lagosDateValue } from "../../lib/lagos-time";
import { sweatPassesCsv } from "../../lib/sweat/passes";

export const prerender = false;

/** Every Sweat Pass as a CSV download (#44). Admin only, by the middleware's `/admin` guard. */
export const GET: APIRoute = async () => {
	const csv = await sweatPassesCsv(env.DB);
	return new Response(csv, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="fit-africa-fest-sweat-passes-${lagosDateValue(Date.now())}.csv"`,
			"X-Content-Type-Options": "nosniff",
		},
	});
};
