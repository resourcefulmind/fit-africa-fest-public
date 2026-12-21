import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { blockBeacon } from "./staff-session";

// Squads (docs/specs/squads.md) against the local fake Paystack. Every run
// starts with Squads switched off; this file switches them on in the local
// D1, so it runs in its own Playwright project (playwright.config.ts), in
// order, and switches them off again at the end.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => blockBeacon(page));

function localSql(sql: string): void {
	execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--command", sql], { stdio: "pipe" });
}

const tag = () => Math.random().toString(36).slice(2, 7);

test("/squad says Squads are not on sale and points to Register while they are switched off", async ({ page }) => {
	await page.goto("/squad");

	const closed = page.locator('[data-squads="closed"]');
	await expect(closed.getByRole("heading", { level: 1, name: "A Squad of 5" })).toBeVisible();
	await expect(closed.getByText("Squads are not on sale right now.")).toBeVisible();
	await expect(closed.getByRole("link", { name: "Sign up free" })).toHaveAttribute("href", "/register?for=sweat#sweat");
	await expect(closed.getByRole("link", { name: "Get a ticket" })).toHaveAttribute("href", "/register?for=rave#rave");

	await page.goto("/register?for=rave");
	await expect(page.locator('[data-choice="squad"]')).toHaveCount(0);
	// Public pages are cached for 60 seconds per URL, so each check reads its own URL.
	await page.goto("/?e2e=squads-off");
	await expect(page.locator("[data-squad-offer]")).toHaveCount(0);
	await page.goto("/programme?e2e=squads-off");
	await expect(page.locator("[data-squad-offer]")).toHaveCount(0);
});

test.describe("while Squads are on", () => {
	test.beforeAll(() => localSql("UPDATE settings SET squads_on = 1 WHERE id = 1"));
	test.afterAll(() => localSql("UPDATE settings SET squads_on = 0 WHERE id = 1"));

	test("Register offers A Squad of 5 with its price, linking to /squad", async ({ page }) => {
		await page.goto("/register?for=rave");

		const card = page.getByRole("link", { name: /A Squad of 5/ });
		await expect(card).toHaveAttribute("href", "/squad");
		await expect(card).toContainText("₦200,000 for five");
	});

	test("Home and the Programme point to /squad while a Squad can be bought", async ({ page }) => {
		await page.goto("/?e2e=squads-on");
		const home = page.locator("[data-squad-offer]:visible");
		await expect(home).toHaveCount(1);
		await expect(home).toHaveText("Squad of 5: ₦200,000 for you and 4 friends");
		await expect(home).toHaveAttribute("href", "/squad");

		await page.goto("/programme?e2e=squads-on");
		const programme = page.locator("[data-squad-offer]");
		await expect(programme).toHaveText("Coming as five? Buy your Squad tickets, ₦200,000 for you and 4 friends.");
		await expect(programme.getByRole("link", { name: "Buy your Squad tickets" })).toHaveAttribute("href", "/squad");
	});

	test("/squad names every field to fix, in form order, before anything is charged", async ({ page }) => {
		await page.goto("/squad");
		await page.locator("#squad-squadName").fill("A".repeat(31));
		await page.locator("#squad-member3Email").fill("not-an-email");
		await page.getByRole("button", { name: "Pay ₦202,150" }).click();

		const summary = page.locator("[data-error-summary]");
		await expect(summary).toBeFocused();
		const items = summary.getByRole("listitem");
		await expect(items.first()).toHaveText("Give your Squad a name, up to 30 characters.");
		await expect(items.last()).toHaveText("Tick the box to agree to the Terms and Privacy.");
		await expect(summary).toContainText("Check member 3's email address, or leave it empty.");
		await expect(page.locator("#squad-squadName")).toHaveAttribute("aria-invalid", "true");
	});

	test("a Squad Lead pays for five on Paystack Checkout and sees all five Tickets, with no code", async ({ page }) => {
		const squadName = `E2E Squad ${tag()}`;
		const names = ["Lead", "Two", "Three", "Four", "Five"].map((n) => `${n} ${tag()}`);

		await page.goto("/squad?code=YABA10");
		await expect(page.locator('input[name="code"]')).toHaveCount(0);
		await expect(page.locator("[data-squad-total]")).toContainText("₦2,150");
		await fillSquad(page, squadName, names);

		await page.getByRole("button", { name: "Pay ₦202,150" }).click();
		await expect(page.getByRole("heading", { name: "Fake Paystack Checkout" })).toBeVisible();
		await expect(page.locator("[data-amount]")).toHaveText("20215000");
		await page.getByRole("button", { name: "Pay", exact: true }).click();
		await expect(page).toHaveURL(/\/register\/done\?/);

		await expectSquadTickets(page, squadName, names);
	});

	test("leaving Paystack lets the Squad's name and places go, and keeps what was typed", async ({ page }) => {
		const squadName = `Left Squad ${tag()}`;
		const names = ["Lead", "Two", "Three", "Four", "Five"].map((n) => `${n} ${tag()}`);
		await page.goto("/squad");
		await fillSquad(page, squadName, names);
		await page.getByRole("button", { name: "Pay ₦202,150" }).click();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();

		await expect(page).toHaveURL(/\/squad\?cancelled=1&ref=ffa-/);
		await expect(page.getByRole("status")).toContainText("nothing was charged");
		await expect(page.locator("#squad-squadName")).toHaveValue(squadName);
		await expect(page.locator("#squad-member5Name")).toHaveValue(names[4]);

		// The same name is free again.
		await page.getByLabel(/I agree to the Terms and Privacy/).check();
		await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
		await page.getByRole("button", { name: "Pay ₦202,150" }).click();
		await expect(page.getByRole("heading", { name: "Fake Paystack Checkout" })).toBeVisible();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
	});

	test("with fewer than 5 places left, Register offers no Squad and /squad says how many are left", async ({ page }) => {
		const taken = `(SELECT COALESCE(SUM(1 + has_plus_one), 0) FROM registrations
		                 WHERE status = 'paid' OR (status = 'held' AND hold_expires_at > unixepoch() * 1000))`;
		localSql(`UPDATE settings SET capacity = ${taken} + 3 WHERE id = 1`);
		try {
			await page.goto("/register?for=rave");
			await expect(page.locator('[data-choice="squad"]')).toHaveCount(0);

			await page.goto("/squad");
			await expect(page.locator('[data-squads="sold-out"]')).toContainText("Only 3 places are left");
			await expect(page.locator("form[data-squad]")).toHaveCount(0);
		} finally {
			localSql("UPDATE settings SET capacity = 200 WHERE id = 1");
		}
	});
});

/** Fills the Squad form; the Turnstile test key solves itself with the dummy token. */
async function fillSquad(page: Page, squadName: string, names: string[]) {
	await page.locator("#squad-squadName").fill(squadName);
	await page.locator("#squad-name").fill(names[0]);
	await page.locator("#squad-phone").fill("0803 000 0950");
	await page.locator("#squad-email").fill("e2e-squad-lead@example.test");
	for (const [i, n] of ([2, 3, 4, 5] as const).entries()) {
		await page.locator(`#squad-member${n}Name`).fill(names[i + 1]);
		// The same phone twice is allowed.
		await page.locator(`#squad-member${n}Phone`).fill(n === 5 ? "0803 000 0950" : `0803 000 095${n}`);
	}
	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
}

async function expectSquadTickets(page: Page, squadName: string, names: string[]) {
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your Squad is in");
	await expect(page.locator("[data-squad]")).toHaveText(`Squad: ${squadName}`);
	for (const name of names) await expect(page.getByRole("link", { name: `Open ticket for ${name}` })).toBeVisible();
	await expect(page.getByRole("link", { name: /Save to my WhatsApp/ })).toHaveCount(1);
	for (const name of names.slice(1)) {
		await expect(page.getByRole("link", { name: new RegExp(`Send to ${name.split(" ")[0]}'s WhatsApp`) })).toBeVisible();
	}
}
