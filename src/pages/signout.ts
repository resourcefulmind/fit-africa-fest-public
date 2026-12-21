import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { endSession, SESSION_COOKIE } from "../lib/auth/session";

export const prerender = false;

/** Ends the session in D1 and clears the cookie. */
export const POST: APIRoute = async ({ cookies, redirect }) => {
	await endSession(env.DB, cookies.get(SESSION_COOKIE)?.value);
	cookies.delete(SESSION_COOKIE, { path: "/", secure: true, httpOnly: true, sameSite: "lax" });
	const response = redirect("/signin", 303);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
