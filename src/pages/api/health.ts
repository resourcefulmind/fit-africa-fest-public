import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { checkHealth } from "../../lib/health";

export const prerender = false;

/** Post-deploy check: is this environment's D1 migrated and its KV bound? */
export const GET: APIRoute = async () => {
	const health = await checkHealth(env);
	return Response.json(health, {
		status: health.ok ? 200 : 503,
		headers: { "cache-control": "no-store" },
	});
};
