import { expect, type Page, type TestInfo } from "@playwright/test";
import { BOOTSTRAP_ADMINS, logMark, signInLinkFor } from "./server-log";

export const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

/** Never call Cloudflare from tests. */
export async function blockBeacon(page: Page): Promise<void> {
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
}

/**
 * A bootstrap Admin address of this spec's own. `staff.spec.ts` uses slots
 * 0 to 3; content specs use 8 and 9 (+10 on the desktop project).
 */
export function adminSlot(testInfo: TestInfo, slot: number): string {
	return BOOTSTRAP_ADMINS[slot + (testInfo.project.name === "phone" ? 0 : 10)];
}

/** Asks for a link on /signin, opens it from the server log and taps Sign in. */
export async function signIn(page: Page, email: string): Promise<void> {
	const mark = await logMark();
	await page.goto("/signin");
	await page.getByLabel("Email").fill(email);
	await page.getByRole("button", { name: "Email me a link" }).click();
	await expect(page.getByRole("status")).toContainText("If that address is on the staff list");
	const link = new URL(await signInLinkFor(email, mark));
	await page.goto(link.pathname + link.search);
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page).not.toHaveURL(/\/signin/);
}
