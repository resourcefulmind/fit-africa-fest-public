import { expect, test, type Page } from "@playwright/test";
import { blockBeacon } from "./staff-session";

// Home's film slot (spec: Decisions > Media): film 04 "The day", muted and
// looping once it scrolls into view, with its poster until then.

test.beforeEach(async ({ page }) => blockBeacon(page));

const film = (page: Page) => page.locator("[data-film-slot] video");
const playing = (page: Page) => film(page).evaluate((v: HTMLVideoElement) => !v.paused);

test("the film waits below the first screen, downloading nothing but its poster", async ({ page }) => {
	const videoRequests: string[] = [];
	page.on("request", (request) => {
		if (request.url().endsWith(".mp4")) videoRequests.push(request.url());
	});
	await page.goto("/");

	const video = film(page);
	await expect(video).toHaveAttribute("preload", "none");
	await expect(video).toHaveAttribute("poster", /^\/film\/the-day-poster\.(webp|jpg)$/);
	expect(await video.evaluate((v: HTMLVideoElement) => [v.muted, v.loop, v.playsInline])).toEqual([true, true, true]);
	await expect(video.locator("source")).toHaveAttribute("src", "/film/the-day.mp4");
	await expect(video.locator("track")).toHaveAttribute("src", "/film/the-day.vtt");
	expect(await playing(page)).toBe(false);
	expect(videoRequests).toEqual([]);
});

test("the film plays muted on a loop once in view, and its buttons pause it and turn the sound on", async ({ page }) => {
	await page.goto("/");
	await film(page).scrollIntoViewIfNeeded();
	await expect.poll(() => playing(page)).toBe(true);

	const slot = page.locator("[data-film-slot]");
	await slot.getByRole("button", { name: "Pause the film" }).click();
	await expect.poll(() => playing(page)).toBe(false);
	await slot.getByRole("button", { name: "Play the film" }).click();
	await expect.poll(() => playing(page)).toBe(true);

	await slot.getByRole("button", { name: "Turn the sound on" }).click();
	expect(await film(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
	await slot.getByRole("button", { name: "Turn the sound off" }).click();
	expect(await film(page).evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
});

test("with reduced motion asked for, the film waits for its Play button", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/");
	await film(page).scrollIntoViewIfNeeded();
	await page.waitForTimeout(1000);
	expect(await playing(page)).toBe(false);

	await page.locator("[data-film-slot]").getByRole("button", { name: "Play the film" }).click();
	await expect.poll(() => playing(page)).toBe(true);
});
