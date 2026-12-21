import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { SYNC_BATCH, syncCheckIns } from "../../../lib/door/checkins";
import { isDeviceId, readCheckIn, type CheckInRecord } from "../../../lib/door/rules";

export const prerender = false;

/**
 * A Door phone sends the Check-ins it made with no signal, up to
 * `SYNC_BATCH` at a time (the middleware keeps this to Door Staff and
 * Admins). JSON only, so no form on another site can post here. Answers with
 * how many it took, which the phone marks as sent.
 */
export const POST: APIRoute = async ({ request, locals }) => {
	if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Send JSON", { status: 415 });
	const body = (await request.json().catch(() => null)) as { device?: unknown; checkIns?: unknown } | null;
	if (!isDeviceId(body?.device) || !Array.isArray(body.checkIns) || body.checkIns.length > SYNC_BATCH) return new Response("Not a sync", { status: 400 });
	const checkIns = body.checkIns.map(readCheckIn);
	if (checkIns.some((c) => c === null)) return new Response("Not a sync", { status: 400 });
	await syncCheckIns(env.DB, locals.staff!, body.device, checkIns as CheckInRecord[], Date.now());
	return Response.json({ synced: checkIns.length });
};
