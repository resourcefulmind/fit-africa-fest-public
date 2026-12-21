import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { knownCheckIns } from "../../../lib/door/checkins";
import { doorEntries, doorList } from "../../../lib/door/list";

export const prerender = false;

/**
 * The Door list for Door Staff and Admins (the middleware checks the role):
 * the whole list, or with `?code=` only the entries whose code starts with it,
 * for a code a Door phone does not have yet. `at` is when the server read it.
 * The whole list also carries every Check-in that counts, so a phone that
 * then loses signal still refuses a Ticket admitted at another gate.
 */
export const GET: APIRoute = async ({ url }) => {
	const at = Date.now();
	const code = url.searchParams.get("code");
	if (code !== null) return Response.json({ at, entries: await doorEntries(env.DB, code) });
	const [entries, checkIns] = await Promise.all([doorList(env.DB), knownCheckIns(env.DB)]);
	return Response.json({ at, entries, checkIns });
};
