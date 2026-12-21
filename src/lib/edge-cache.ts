/**
 * Public pages are rendered on the server and kept in the Workers Cache API
 * of the data centre that served them, so an Admin's edit to Sponsors, the
 * Programme or the FAQ shows everywhere within 60 seconds with no deploy
 * (spec: Decisions > Public page rendering).
 *
 * Opt-in: only a 200 response that carries an `s-maxage` (a public page sets
 * `PUBLIC_PAGE_CACHE`) is stored. Staff pages are `private, no-store`, so they
 * never are. The Cache API does nothing on workers.dev, so staging and branch
 * previews always render fresh.
 */

/** What a public page sends: browsers revalidate, the edge keeps it 60 seconds. */
export const PUBLIC_PAGE_CACHE = "public, max-age=0, must-revalidate, s-maxage=60";

/** The paths whose content comes from Admin forms, purged after every content edit. */
export const CONTENT_PAGES: readonly string[] = ["/", "/programme", "/faq", "/partners", "/stay", "/terms", "/fit-africa-fest.ics"];

// Bookkeeping headers on the stored copy, removed before a response leaves.
const CACHED_AT = "X-Edge-Cached-At";
const TTL = "X-Edge-Ttl";
const CLIENT_CACHE_CONTROL = "X-Edge-Client-Cache-Control";
const STATUS = "X-Edge-Cache";

export interface EdgeCacheOptions {
	cache: Cache;
	now?: () => number;
	/** Lets the Worker return before the cache write finishes. */
	waitUntil?: (promise: Promise<unknown>) => void;
}

/** Answers `request` from the cache while its entry is fresh, otherwise renders and stores it. */
export async function edgeCached(
	request: Request,
	render: () => Promise<Response>,
	{ cache, now = Date.now, waitUntil }: EdgeCacheOptions,
): Promise<Response> {
	if (request.method !== "GET") return render();

	const hit = await cache.match(request);
	if (hit) {
		const ttlMs = Number(hit.headers.get(TTL)) * 1000;
		const cachedAt = Number(hit.headers.get(CACHED_AT));
		if (now() - cachedAt < ttlMs) {
			const out = withStatus(hit, "HIT");
			out.headers.set("Cache-Control", hit.headers.get(CLIENT_CACHE_CONTROL) ?? "no-store");
			out.headers.delete(CLIENT_CACHE_CONTROL);
			out.headers.delete(TTL);
			return out;
		}
	}

	const response = await render();
	const ttl = sharedMaxAge(response.headers.get("Cache-Control"));
	if (response.status !== 200 || ttl === null || ttl <= 0 || response.headers.has("Set-Cookie")) return response;

	// The stored copy states its lifetime as a plain max-age, which every cache
	// honours; the browser-facing header is restored on the way out. The clock
	// check above is what tests rely on, the cache's own expiry is the backstop.
	const stored = new Response(response.clone().body, response);
	stored.headers.set("Cache-Control", `public, max-age=${ttl}`);
	stored.headers.set(CLIENT_CACHE_CONTROL, response.headers.get("Cache-Control") ?? "");
	stored.headers.set(TTL, String(ttl));
	stored.headers.set(CACHED_AT, String(now()));
	const write = cache.put(request, stored);
	if (waitUntil) waitUntil(write);
	else await write;
	return withStatus(response, "MISS");
}

/** The cache public pages live in (a named Workers cache, same rules as `caches.default`). */
export const publicPageCache = (): Promise<Cache> => caches.open("public-pages");

/** Drops this data centre's copies of the content pages, so the Admin who edited sees it at once. */
export async function purgeContentPages(cache: Cache, origin: string): Promise<void> {
	await Promise.all(CONTENT_PAGES.map((path) => cache.delete(new URL(path, origin).toString())));
}

function sharedMaxAge(cacheControl: string | null): number | null {
	const match = cacheControl?.match(/(?:^|,)\s*s-maxage=(\d+)/i);
	return match ? Number(match[1]) : null;
}

function withStatus(response: Response, status: "HIT" | "MISS"): Response {
	const out = new Response(response.body, response);
	out.headers.delete(CACHED_AT);
	out.headers.set(STATUS, status);
	return out;
}
