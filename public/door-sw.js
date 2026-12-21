// The Door app's service worker (spec: Design > Door, ADR 0002). It keeps the
// Door page and its files on the phone so Check-in works with no signal; the
// Door list and Check-ins live in IndexedDB, not here. It sits at the site
// root so its scope can be `/door`, and it answers only for that page and the
// files it loads. Bump CACHE when this file changes how it caches.
const CACHE = "door-v1";
const PAGE = "/door";
// A page request that takes longer than this is answered from the phone: the
// gate's signal is often there but too weak to finish loading.
const PAGE_TIMEOUT_MS = 4000;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
			await self.clients.claim();
		})(),
	);
});

// The page sends the files it loaded the first time, before this worker
// controlled it, so they are on the phone too.
self.addEventListener("message", (event) => {
	const urls = Array.isArray(event.data?.cache) ? event.data.cache.filter((href) => ownFile(href) || new URL(href, self.location.origin).pathname === PAGE) : [];
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await Promise.all(urls.map(async (url) => (await cache.match(url, { ignoreVary: true })) || cache.add(url).catch(() => {})));
			event.ports[0]?.postMessage("stored");
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const request = event.request;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (request.mode === "navigate" && (url.pathname === PAGE || url.pathname === `${PAGE}/`)) event.respondWith(page(request));
	else if (ownFile(url.href)) event.respondWith(file(request));
});

/** Built files are named by their content, so a stored copy is always right. */
function ownFile(href) {
	const url = new URL(href, self.location.origin);
	return url.origin === self.location.origin && (url.pathname.startsWith("/_astro/") || url.pathname === "/door.webmanifest" || url.pathname === "/favicon.svg" || url.pathname === "/icon-192.png");
}

/**
 * The Door page from the network when it answers in time, so a signed-out
 * phone is sent to sign in; otherwise the copy from the last visit.
 */
async function page(request) {
	const cache = await caches.open(CACHE);
	const network = fetch(request).then(async (response) => {
		if (response.status === 200 && response.type === "basic" && !response.redirected) await cache.put(PAGE, response.clone());
		return response;
	});
	const stored = new Promise((resolve) => setTimeout(() => cache.match(PAGE).then(resolve), PAGE_TIMEOUT_MS));
	try {
		const first = await Promise.race([network, stored]);
		return first ?? (await network);
	} catch {
		return (await cache.match(PAGE)) ?? Response.error();
	}
}

// The asset server sends `Vary: Origin`, and a module script's request and the
// one that stored it differ in Origin; a built file is the same either way.
async function file(request) {
	const cache = await caches.open(CACHE);
	const stored = await cache.match(request, { ignoreVary: true });
	if (stored) return stored;
	const response = await fetch(request);
	if (response.status === 200) await cache.put(request, response.clone());
	return response;
}
