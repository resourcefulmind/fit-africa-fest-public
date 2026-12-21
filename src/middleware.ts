import { env } from "cloudflare:workers";
import { defineMiddleware } from "astro:middleware";
import { forbidden } from "./lib/auth/refusals";
import { authorize, rolesFor } from "./lib/auth/roles";
import { SESSION_COOKIE, staffForSession } from "./lib/auth/session";

/**
 * Role guard for every request to a staff area (`/admin`, `/rep`, `/door`
 * and their `/api` twins), and deny-by-default for unlisted `/api` routes.
 * Middleware only runs for on-demand pages, so every staff page must export
 * `prerender = false`.
 */
export const onRequest = defineMiddleware(async (context, next) => {
	const path = normalisePath(context.url.pathname);
	if (path === null) return new Response("Bad request", { status: 400 });
	const isApi = path === "/api" || path.startsWith("/api/");
	const isStaffArea = rolesFor(path) !== null;

	if (!isStaffArea) {
		if (authorize(path, null) === "not-found") return new Response("Not found", { status: 404 });
		return next();
	}

	const staff = await staffForSession(env.DB, context.cookies.get(SESSION_COOKIE)?.value, Date.now());
	const access = authorize(path, staff);
	if (access === "unauthenticated") {
		return isApi ? noStore(new Response("Unauthorised", { status: 401 })) : noStore(context.redirect("/signin", 303));
	}
	if (access !== "allow") return noStore(forbidden());

	context.locals.staff = staff!;
	return noStore(await next());
});

/**
 * The path as the router will see it: decoded (so `/%61dmin` is `/admin`),
 * repeated and trailing slashes collapsed, lower-cased so a case variant is
 * still guarded. Null when the encoding is malformed.
 */
function normalisePath(pathname: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return null;
	}
	return decoded.replace(/\/{2,}/g, "/").replace(/\/+$/, "").toLowerCase() || "/";
}

/**
 * Staff responses are never cached by the edge or the browser. The one
 * exception is the Door app, whose own service worker keeps the Door page on
 * the phone for the gate (ADR 0002).
 */
function noStore(response: Response): Response {
	const headers = new Headers(response.headers);
	headers.set("Cache-Control", "private, no-store");
	headers.set("Referrer-Policy", "no-referrer");
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
