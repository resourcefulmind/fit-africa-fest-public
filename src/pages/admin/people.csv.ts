import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { peopleCsv } from "../../lib/admin/people";
import { lagosDateValue } from "../../lib/lagos-time";

export const prerender = false;

/** Every Holder as a CSV download (docs/specs/people.md). Admin only, by the middleware's `/admin` guard. */
export const GET: APIRoute = async () => {
	const csv = await peopleCsv(env.DB);
	return new Response(csv, {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="fit-africa-fest-people-${lagosDateValue(Date.now())}.csv"`,
			"X-Content-Type-Options": "nosniff",
		},
	});
};
