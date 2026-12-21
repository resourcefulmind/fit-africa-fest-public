import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { claimCheckIn } from "../../../lib/door/checkins";
import { isDeviceId, readCheckIn } from "../../../lib/door/rules";

export const prerender = false;

/**
 * A Door phone with signal claims a Check-in before it shows green (the
 * middleware keeps this to Door Staff and Admins). JSON only, so no form on
 * another site can post here. Answers with the code's entry as the server
 * reads it now and the Check-in that counts.
 */
export const POST: APIRoute = async ({ request, locals }) => {
	if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Send JSON", { status: 415 });
	const body = (await request.json().catch(() => null)) as { device?: unknown; checkIn?: unknown } | null;
	const checkIn = readCheckIn(body?.checkIn);
	if (!isDeviceId(body?.device) || checkIn === null) return new Response("Not a Check-in", { status: 400 });
	return Response.json(await claimCheckIn(env.DB, locals.staff!, body.device, checkIn, Date.now()));
};
