import { expect, test, type Locator, type Page } from "@playwright/test";
import { blockBeacon } from "./staff-session";

// The fixed bars at the foot of a phone screen (Home's ticket bar, Register's
// Pay bar) must never hide what the keyboard has just focused (WCAG 2.2
// 2.4.11), and Home's bar takes no focus while it waits off-screen.

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== "phone", "the bars show on phones only");
	await blockBeacon(page);
});

/** How many pixels of `a` the bar `b` covers, top to bottom. */
function covered(a: { y: number; height: number } | null, b: { y: number; height: number } | null): number {
	if (!a || !b) return -1;
	return Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

/**
 * Puts `target` low on the screen, where the bar sits over it, then focuses
 * the control before it and presses Tab, as a keyboard user reaching it would.
 */
async function tabTo(page: Page, target: Locator) {
	await target.focus();
	await page.keyboard.press("Shift+Tab");
	await target.evaluate((el) => {
		const box = el.getBoundingClientRect();
		window.scrollTo({ top: window.scrollY + box.bottom - window.innerHeight + 4, behavior: "instant" });
	});
	// Let the bar's observers settle at the new position.
	await page.waitForTimeout(800);
	await page.keyboard.press("Tab");
	await expect(target).toBeFocused();
}

test("Home's ticket bar never covers the focused control and takes no focus while hidden", async ({ page }) => {
	await page.goto("/");
	const bar = page.locator("[data-sticky-cta]");
	const barLink = bar.locator("a");

	// Off-screen at the top of the page: inert, so Tab never lands in it unseen.
	await expect(bar).toHaveAttribute("inert", "");
	expect(await barLink.evaluate((el: HTMLElement) => (el.focus(), document.activeElement === el))).toBe(false);

	const maps = page.getByRole("link", { name: "Open in Google Maps" });
	await tabTo(page, maps);

	await expect(bar).toHaveClass(/\bon\b/);
	await expect(bar).not.toHaveAttribute("inert");
	await expect.poll(async () => covered(await maps.boundingBox(), await bar.boundingBox())).toBe(0);
});

test("Register's Pay bar never covers the focused field", async ({ page }) => {
	await page.goto("/register?for=rave");
	const bar = page.locator(".bar");
	const email = page.getByLabel("Email", { exact: true });
	await expect(bar).toBeVisible();

	await tabTo(page, email);

	await expect.poll(async () => covered(await email.boundingBox(), await bar.boundingBox())).toBe(0);
});
