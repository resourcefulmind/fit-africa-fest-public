import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { anyEmailTo, BOOTSTRAP_ADMINS, logMark, signInLinkFor } from "./server-log";

const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

/** A bootstrap Admin address of this test's own, so parallel tests never share a rate limit. */
function adminFor(testInfo: TestInfo, slot: number): string {
	return BOOTSTRAP_ADMINS[slot + (testInfo.project.name === "phone" ? 0 : 10)];
}

const uniqueEmail = (role: string) => `e2e-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

async function newPage(browser: Browser, testInfo: TestInfo): Promise<Page> {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	const page = await context.newPage();
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	return page;
}

/** Asks for a link on /signin, opens it from the log and taps Sign in. */
async function signIn(page: Page, email: string): Promise<void> {
	const mark = await logMark();
	await page.goto("/signin");
	await page.getByLabel("Email").fill(email);
	await page.getByRole("button", { name: "Email me a link" }).click();
	await expect(page.getByRole("status")).toContainText("If that address is on the staff list");
	const link = new URL(await signInLinkFor(email, mark));
	await page.goto(link.pathname + link.search);
	await page.getByRole("button", { name: "Sign in" }).click();
}

async function addStaff(page: Page, name: string, email: string, role: "Rep" | "Door Staff" | "Admin") {
	await page.goto("/admin/staff");
	const form = page.locator("form", { has: page.getByRole("button", { name: "Add", exact: true }) });
	await form.getByLabel("Name").fill(name);
	await form.getByLabel("Email").fill(email);
	await form.getByLabel("Role").selectOption({ label: role });
	await form.getByRole("button", { name: "Add", exact: true }).click();
	await expect(page.getByRole("status")).toContainText("Added");
}

test.describe("signed out", () => {
	test("staff pages send you to sign in, staff APIs answer 401, and unlisted APIs do not exist", async ({ request }) => {
		for (const path of ["/admin", "/admin/staff", "/rep", "/door", "/%61dmin", "/ADMIN", "/admin/"]) {
			const response = await request.get(path, { maxRedirects: 0 });
			expect(response.status(), path).toBe(303);
			expect(response.headers()["location"], path).toBe("/signin");
			expect(response.headers()["cache-control"], path).toBe("private, no-store");
		}
		expect((await request.get("/api/admin/staff", { maxRedirects: 0 })).status()).toBe(401);
		expect((await request.get("/api/door/guests", { maxRedirects: 0 })).status()).toBe(401);
		expect((await request.get("/api/not-a-route", { maxRedirects: 0 })).status()).toBe(404);
		expect((await request.post("/admin/staff", { maxRedirects: 0, form: { action: "add" } })).status()).not.toBe(200);
	});

	test("asking for a link for an address that is not on the staff list looks the same and sends nothing", async ({ page }) => {
		const stranger = uniqueEmail("stranger");
		const mark = await logMark();

		await page.goto("/signin");
		await page.getByLabel("Email").fill(stranger);
		await page.getByRole("button", { name: "Email me a link" }).click();

		await expect(page.getByRole("status")).toContainText("If that address is on the staff list, a sign-in link is on its way");
		await page.waitForTimeout(1000);
		expect(await anyEmailTo(stranger, mark)).toBe(false);
	});

	test("a sign-in link that does not work comes back with the error focused and named in the title", async ({ page }) => {
		// A made-up token: refused like a used one, and no sign-in link is spent.
		await page.goto("/signin/verify?t=e2e-not-a-real-token");
		await page.getByRole("button", { name: "Sign in" }).click();

		await expect(page).toHaveURL("/signin?e=invalid");
		const alert = page.getByRole("alert");
		await expect(alert).toContainText("expired or was already used");
		await expect(alert).toBeFocused();
		await expect(page).toHaveTitle(/^Error: Sign in/);
	});
});

test("a bootstrap Admin signs in with an emailed link, which then never works again", async ({ page }, testInfo) => {
	const admin = adminFor(testInfo, 0);
	const mark = await logMark();
	await page.goto("/signin");
	await page.getByLabel("Email").fill(admin);
	await page.getByRole("button", { name: "Email me a link" }).click();
	const link = new URL(await signInLinkFor(admin, mark));

	await page.goto(link.pathname + link.search);
	const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/admin");
	await page.getByRole("button", { name: "Sign in" }).click();

	await expect(page).toHaveURL("/admin");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Admin");
	expect((await response).headers()["cache-control"]).toBe("private, no-store");

	const again = await newPage(page.context().browser()!, testInfo);
	await again.goto(link.pathname + link.search);
	await again.getByRole("button", { name: "Sign in" }).click();
	await expect(again).toHaveURL("/signin?e=invalid");
	await expect(again.getByRole("alert")).toContainText("expired or was already used");
});

test("an Admin adds a Rep and Door Staff, and each reaches only their own area", async ({ page, browser }, testInfo) => {
	const rep = uniqueEmail("rep");
	const door = uniqueEmail("door");
	await signIn(page, adminFor(testInfo, 1));
	await addStaff(page, "Ada Rep", rep, "Rep");
	await addStaff(page, "Bola Door", door, "Door Staff");
	await expect(page.locator(`tr[data-email="${rep}"]`)).toContainText("Ada Rep");

	const repPage = await newPage(browser, testInfo);
	await signIn(repPage, rep);
	await expect(repPage).toHaveURL("/rep");
	const refused = await repPage.request.get("/admin", { maxRedirects: 0 });
	expect(refused.status()).toBe(403);
	expect(await refused.text()).toBe("This page is not open to your role. Go back to your staff home.");
	expect((await repPage.request.get("/admin/staff", { maxRedirects: 0 })).status()).toBe(403);
	expect((await repPage.request.get("/admin/refunds", { maxRedirects: 0 })).status()).toBe(403);
	expect((await repPage.request.get("/admin/rooms.csv", { maxRedirects: 0 })).status()).toBe(403);
	expect((await repPage.request.post("/admin/refunds", { maxRedirects: 0, form: { reference: "ffa-x-1", note: "x" } })).status()).toBe(403);
	expect((await repPage.request.post("/admin/partners", { maxRedirects: 0, form: { action: "handled", id: "1" } })).status()).toBe(403);
	expect((await repPage.request.get("/door", { maxRedirects: 0 })).status()).toBe(403);
	expect((await repPage.request.get("/api/admin/staff", { maxRedirects: 0 })).status()).toBe(403);
	expect((await repPage.request.post("/admin/staff", { maxRedirects: 0, form: { action: "add" } })).status()).toBe(403);

	const doorPage = await newPage(browser, testInfo);
	await signIn(doorPage, door);
	await expect(doorPage).toHaveURL("/door");
	for (const path of ["/admin", "/rep", "/api/admin/staff", "/api/rep/sales"]) {
		expect((await doorPage.request.get(path, { maxRedirects: 0 })).status(), path).toBe(403);
	}
});

test("an Admin changes a role or removes someone, and their access ends at once", async ({ page, browser }, testInfo) => {
	const moved = uniqueEmail("moved");
	const removed = uniqueEmail("removed");
	await signIn(page, adminFor(testInfo, 2));
	await addStaff(page, "Chi Moved", moved, "Rep");
	await addStaff(page, "Dayo Removed", removed, "Rep");
	const movedPage = await newPage(browser, testInfo);
	const removedPage = await newPage(browser, testInfo);
	await signIn(movedPage, moved);
	await signIn(removedPage, removed);

	const movedRow = page.locator(`tr[data-email="${moved}"]`);
	await movedRow.getByRole("combobox").selectOption({ label: "Door Staff" });
	await movedRow.getByRole("button", { name: "Change role" }).click();
	await expect(page.getByRole("status")).toContainText("Role changed");
	await expect(page.locator(`tr[data-email="${moved}"] select`)).toHaveValue("door");
	const row = page.locator(`tr[data-email="${removed}"]`);
	await row.locator("summary", { hasText: "Remove" }).click();
	await row.getByRole("button", { name: "Yes, remove Dayo Removed" }).click();
	await expect(page.getByRole("status")).toContainText("Removed");
	await expect(page.locator(`tr[data-email="${removed}"]`)).toHaveCount(0);

	expect((await movedPage.request.get("/rep", { maxRedirects: 0 })).headers()["location"]).toBe("/signin");
	expect((await removedPage.request.get("/rep", { maxRedirects: 0 })).headers()["location"]).toBe("/signin");

	const mark = await logMark();
	await removedPage.goto("/signin");
	await removedPage.getByLabel("Email").fill(removed);
	await removedPage.getByRole("button", { name: "Email me a link" }).click();
	await removedPage.waitForTimeout(1000);
	expect(await anyEmailTo(removed, mark)).toBe(false);

	await signIn(movedPage, moved);
	await expect(movedPage).toHaveURL("/door");
});

test("signing out ends the session", async ({ page }, testInfo) => {
	await signIn(page, adminFor(testInfo, 3));
	await expect(page).toHaveURL("/admin");

	await page.getByRole("button", { name: "Sign out" }).click();

	await expect(page).toHaveURL("/signin");
	expect((await page.request.get("/admin", { maxRedirects: 0 })).status()).toBe(303);
});
