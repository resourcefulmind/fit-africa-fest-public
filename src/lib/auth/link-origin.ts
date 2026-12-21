const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The origin a sign-in link points at. Production sets SITE_URL, so links
 * always name `https://fitafricafest.com` whatever Host the request carried.
 * A plain-http local server (dev, Playwright) gets its own origin so links
 * work there. Staging leaves SITE_URL empty: its workers.dev and preview
 * hosts are only reachable through Cloudflare's routing, which picks the
 * Worker by Host, so the request origin is one of ours.
 */
export function linkOrigin(siteUrl: string | undefined, requestUrl: URL): string {
	if (requestUrl.protocol === "http:" && LOCAL_HOSTS.has(requestUrl.hostname)) return requestUrl.origin;
	const configured = siteUrl?.trim();
	return configured ? new URL(configured).origin : requestUrl.origin;
}
