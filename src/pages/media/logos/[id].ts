import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { readLogo } from "../../../lib/content/logos";

export const prerender = false;

/**
 * A Sponsor logo from KV. Each upload has its own id, so browsers keep it for
 * a year and the edge for a day (one KV read per data centre per day).
 * SVG is sandboxed: opened on its own it can run no script on this origin.
 */
export const GET: APIRoute = async ({ params }) => {
	const logo = await readLogo(env.MEDIA, params.id ?? "");
	if (logo === null) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
	return new Response(logo.body, {
		headers: {
			"Content-Type": logo.type,
			"Cache-Control": "public, max-age=31536000, immutable, s-maxage=86400",
			"X-Content-Type-Options": "nosniff",
			"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
		},
	});
};
