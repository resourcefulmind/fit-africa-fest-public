import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { loadSocials, socialTarget } from "../lib/socials";

export const prerender = false;

/** Opens Fit Africa Fest's Instagram, set in Admin settings: the address the Wristband's code holds. */
export const GET: APIRoute = async () =>
	new Response(null, { status: 302, headers: { Location: socialTarget(await loadSocials(env.DB), "instagram"), "Cache-Control": "no-store" } });
