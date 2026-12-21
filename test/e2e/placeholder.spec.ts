import { expect, test } from "@playwright/test";

const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

test.beforeEach(async ({ page }) => {
	// Never call Cloudflare from tests; the beacon tag is what we check.
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
});

test("Home names the festival, its date and venue", async ({ page }) => {
	const response = await page.goto("/");

	expect(response?.status()).toBe(200);
	await expect(page).toHaveTitle(/Fit Africa Fest/);
	await expect(page.locator("[data-band]")).toContainText(/Fit\s+Africa\s+Fest/i);
	await expect(page.locator("[data-band]")).toContainText("05.12.26");
	await expect(page.getByText(/Welcome Centre Hotels/).filter({ visible: true }).first()).toBeVisible();
});

test("the page is painted from the design tokens", async ({ page }) => {
	await page.goto("/");

	const colours = await page.evaluate(() => {
		const band = document.querySelector("[data-band]");
		return {
			ground: getComputedStyle(document.body).backgroundColor,
			band: band ? getComputedStyle(band).backgroundColor : null,
		};
	});

	// ink #0b0c0e and neon #e6ff3a from DESIGN.md
	expect(colours).toEqual({ ground: "rgb(11, 12, 14)", band: "rgb(230, 255, 58)" });
});

test("Anton and Bricolage Grotesque load from this site, not a font CDN", async ({ page }) => {
	const fontRequests: string[] = [];
	page.on("request", (request) => {
		if (request.resourceType() === "font") fontRequests.push(request.url());
	});

	await page.goto("/");
	const loaded = await page.evaluate(async () => {
		await document.fonts.ready;
		return [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family);
	});

	expect(loaded.join(" ")).toMatch(/Anton/);
	expect(loaded.join(" ")).toMatch(/Bricolage Grotesque/);
	// One file per family: the Latin files carry ₦, so Home's prices need no Latin Extended download.
	expect(fontRequests).toHaveLength(2);
	expect(await page.locator('link[rel="preload"][as="font"]').count()).toBe(1);
	const origin = new URL(page.url()).origin;
	for (const url of fontRequests) expect(new URL(url).origin).toBe(origin);
});

test("the Web Analytics beacon carries the configured token", async ({ page }) => {
	const response = await page.goto("/", { waitUntil: "load" });

	// Not in the HTML, where a cross-origin script would hold the first paint: added once the page has loaded.
	expect(await response?.text()).not.toMatch(/<script[^>]*\ssrc="https:\/\/static\.cloudflareinsights\.com\//);
	const beacon = page.locator(`script[src="${BEACON_SRC}"]`);
	await expect(beacon).toHaveCount(1);
	expect(JSON.parse((await beacon.getAttribute("data-cf-beacon")) ?? "{}")).toEqual({
		token: "e2e-beacon-token",
	});
});

test("the health route reports a migrated D1 and a reachable KV", async ({ request }) => {
	const response = await request.get("/api/health");

	expect(response.status()).toBe(200);
	expect(response.headers()["cache-control"]).toBe("no-store");
	expect(await response.json()).toEqual({
		ok: true,
		environment: "production",
		d1: "ok",
		kv: "ok",
	});
});
