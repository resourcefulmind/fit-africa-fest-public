import { expect, test, type Page } from "@playwright/test";
import { blockBeacon } from "./staff-session";

test.beforeEach(async ({ page }) => blockBeacon(page));

/** Scrolls to an element so its lazy image loads, then waits for that image to decode. */
async function loaded(page: Page, selector: string) {
	const img = page.locator(`${selector} img`);
	await img.scrollIntoViewIfNeeded();
	await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
	return img;
}

test("Home shows its photos from this site, never from a photo library", async ({ page }) => {
	const site = new URL(test.info().project.use.baseURL!).origin;
	const photoRequests: string[] = [];
	page.on("request", (request) => {
		if (request.resourceType() === "image" || /unsplash/i.test(request.url())) photoRequests.push(request.url());
	});

	await page.goto("/");
	for (const selector of [".p.day", ".p.night", "#night"]) {
		const img = await loaded(page, selector);
		const src = await img.evaluate((el: HTMLImageElement) => el.currentSrc);
		expect(new URL(src).origin, selector).toBe(site);
		expect(new URL(src).pathname, selector).toMatch(/^\/images\/[a-z-]+\/[a-z-]+-\d-\d+\.(avif|webp)$/);
		expect(await img.getAttribute("width"), selector).toMatch(/^\d+$/);
		expect(await img.getAttribute("height"), selector).toMatch(/^\d+$/);
	}

	const photos = photoRequests.filter((url) => new URL(url).pathname.startsWith("/images/"));
	expect(photos.length).toBeGreaterThanOrEqual(3);
	expect(photoRequests.filter((url) => /unsplash/i.test(url))).toEqual([]);
});

test("the night hero is fetched first and everything below the fold waits", async ({ page }) => {
	await page.goto("/");

	const preloads = page.locator('link[rel="preload"][as="image"]');
	expect(await preloads.count()).toBe(2);
	for (const link of await preloads.all()) {
		expect(await link.getAttribute("imagesrcset")).toContain("/night-");
		expect(await link.getAttribute("fetchpriority")).toBe("high");
	}
	await expect(page.locator(".p.night img")).toHaveAttribute("fetchpriority", "high");
	await expect(page.locator(".p.night img")).toHaveAttribute("loading", "eager");
	await expect(page.locator(".p.day img")).toHaveAttribute("loading", "eager");
	await expect(page.locator("#night img")).toHaveAttribute("loading", "lazy");
});

// The screens Home must look sharp on: the corners of the desktop range
// (1280 to 1920 wide, 720 to 1400 tall, at 2x), a tall window and a MacBook
// Air, and phones from 360 to 430 wide at 3x.
const SHARP_SCREENS = [
	{ width: 1440, height: 1320, scale: 2 },
	{ width: 1512, height: 982, scale: 2 },
	{ width: 1280, height: 720, scale: 2 },
	{ width: 1920, height: 1400, scale: 2 },
	{ width: 1280, height: 1400, scale: 2 },
	{ width: 1920, height: 720, scale: 2 },
	{ width: 390, height: 844, scale: 3 },
	{ width: 360, height: 780, scale: 3 },
	{ width: 430, height: 932, scale: 3 },
];

for (const screen of SHARP_SCREENS) {
	test(`every photo has at least a screen pixel per image pixel at ${screen.width}x${screen.height} @${screen.scale}x`, async ({ browser }, testInfo) => {
		test.skip(testInfo.project.name !== "desktop", "sets its own screen sizes, so runs once");
		const phone = screen.width < 900;
		const context = await browser.newContext({
			baseURL: testInfo.project.use.baseURL,
			viewport: { width: screen.width, height: screen.height },
			deviceScaleFactor: screen.scale,
			isMobile: phone,
			hasTouch: phone,
		});
		const page = await context.newPage();
		await blockBeacon(page);
		await page.goto("/");

		for (const selector of [".p.day", ".p.night", "#night"]) {
			const img = await loaded(page, selector);
			const { drawn, file, src } = await img.evaluate(async (el: HTMLImageElement) => {
				// naturalWidth of a srcset image is scaled by its density; load the file alone for its real pixels.
				const probe = new Image();
				probe.src = el.currentSrc;
				await probe.decode();
				const box = el.getBoundingClientRect();
				// object-fit: cover draws the image at whichever fit fills both sides.
				const drawn = Math.max(box.width, box.height * (probe.naturalWidth / probe.naturalHeight));
				return { drawn, file: probe.naturalWidth, src: new URL(el.currentSrc).pathname };
			});
			// Less a pixel for the rounding of each file's height.
			expect(file, `${selector}: ${src} is drawn ${drawn.toFixed(1)}px wide`).toBeGreaterThanOrEqual(Math.round(drawn * screen.scale) - 1);
		}
		await context.close();
	});
}

test("stock photos are described as stock, never as past attendees", async ({ page }) => {
	await page.goto("/");

	for (const img of await page.locator(".p img, #night img").all()) {
		await expect(img).toHaveAttribute("alt", /^Stock photo\b/);
		expect(await img.getAttribute("alt")).not.toMatch(/Fit Africa Fest|attendee|guest/i);
	}
	await expect(page.locator("[data-photo-credits]")).toHaveCount(0);
});
