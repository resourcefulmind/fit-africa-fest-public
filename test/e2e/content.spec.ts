import { expect, test, type Page } from "@playwright/test";
import { adminSlot, blockBeacon, signIn } from "./staff-session";

// One Admin edits the content tables, which every page reads, so the steps
// run in order on the desktop project only. The e2e server empties the
// content tables before each run (playwright.config.ts).
test.describe.configure({ mode: "serial" });

// A real 1x1 PNG, so the browser can decode the logo.
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let admin: Page;

test.beforeAll(async ({ browser }, testInfo) => {
	test.skip(testInfo.project.name !== "desktop", "content edits run once, on desktop");
	admin = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
	await blockBeacon(admin);
	await signIn(admin, adminSlot(testInfo, 8));
});

test.afterAll(async () => admin?.close());
test.beforeEach(async ({ page }) => blockBeacon(page));

async function addFaq(question: string, answer: string) {
	await admin.goto("/admin/faq");
	const form = admin.locator("form[data-add]");
	await form.getByLabel("Question").fill(question);
	await form.getByLabel("Answer").fill(answer);
	await form.getByRole("button", { name: "Add question" }).click();
	await expect(admin.getByRole("status")).toContainText("Added");
}

test("before any content exists, the public pages say so plainly", async ({ page }) => {
	await page.goto("/");
	await expect(page.locator("#programme")).toContainText("Session times are being finalised");
	await expect(page.locator("#partners")).toContainText("Partners to be announced");
	await expect(page.locator("#partners img")).toHaveCount(0);
	await expect(page.locator("#faq details")).toHaveCount(0);

	await page.goto("/programme");
	await expect(page.getByRole("main")).toContainText("Session times are being finalised");
	await page.goto("/faq");
	await expect(page.getByRole("main")).toContainText("Answers are on their way");
});

test("content pages are for Admins only", async ({ request }) => {
	for (const path of ["/admin/faq", "/admin/programme", "/admin/sponsors"]) {
		const response = await request.get(path, { maxRedirects: 0 });
		expect(response.status(), path).toBe(303);
		expect(response.headers()["location"], path).toBe("/signin");
	}
});

test("an Admin's FAQ entries show on the FAQ page, and the first five on Home", async ({ page }) => {
	for (let n = 1; n <= 6; n += 1) {
		await addFaq(`Sample question ${n}?`, n === 2 ? "Sample answer 2. Email hello@fitafricafest.com, or see the Stay page." : `Sample answer ${n}.`);
	}

	await page.goto("/faq");
	await expect(page.locator("main details summary")).toHaveText(Array.from({ length: 6 }, (_, i) => `Sample question ${i + 1}?`));
	await page.getByText("Sample question 2?").click();
	await expect(page.getByText("Sample answer 2.")).toBeVisible();
	// The Admin typed plain text; the address and the page name become links.
	const answer = page.locator("main details").nth(1);
	await expect(answer.getByRole("link", { name: "hello@fitafricafest.com" })).toHaveAttribute("href", "mailto:hello@fitafricafest.com");
	await expect(answer.getByRole("link", { name: "Stay page" })).toHaveAttribute("href", "/stay");

	await page.goto("/");
	await expect(page.locator("#faq details summary")).toHaveText(Array.from({ length: 5 }, (_, i) => `Sample question ${i + 1}?`));

	// Moving the sixth up puts it on Home in place of the fifth.
	await admin.goto("/admin/faq");
	await admin.getByRole("button", { name: 'Move up "Sample question 6?"' }).click();
	await expect(admin.getByRole("status")).toContainText("Moved");
	await page.goto("/");
	await expect(page.locator("#faq details summary").nth(4)).toHaveText("Sample question 6?");
});

test("an Admin's Programme shows on the Programme page and in the Home preview, and sets the countdown target", async ({ page }) => {
	await admin.goto("/admin/programme");
	const form = admin.locator("form[data-add]");
	await form.getByLabel("Title").fill("Sample morning session");
	await form.getByLabel("Starts").fill("07:00");
	await form.getByLabel("Ends").fill("08:30");
	await form.getByLabel("Description").fill("Sample description.");
	await form.getByRole("button", { name: "Add item" }).click();
	await expect(admin.getByRole("status")).toContainText("Added");

	await admin.locator("form[data-add]").getByLabel("Title").fill("Sample evening session");
	await admin.locator("form[data-add]").getByLabel("Label while the time is unknown").fill("Evening");
	await admin.locator("form[data-add]").getByRole("button", { name: "Add item" }).click();
	await expect(admin.getByRole("status")).toContainText("Added");

	await page.goto("/programme");
	const rows = page.locator("main [data-programme] li");
	await expect(rows).toHaveCount(2);
	await expect(rows.nth(0)).toContainText("07:00");
	await expect(rows.nth(0)).toContainText("Sample morning session");
	await expect(rows.nth(0)).toContainText("Sample description.");
	await expect(rows.nth(1)).toContainText("Evening");
	await expect(page.getByRole("main")).not.toContainText("Session times are being finalised");

	await page.goto("/");
	await expect(page.locator("#programme [data-programme] li")).toHaveCount(2);
	// Home splits the Programme: a 7am start is the day, an "Evening" label the night.
	await expect(page.getByRole("region", { name: "By day" })).toContainText("Sample morning session");
	await expect(page.getByRole("region", { name: "By night" })).toContainText("Sample evening session");
	await expect(page.locator("[data-countdown]").first()).toHaveAttribute("data-target", String(Date.parse("2026-12-05T07:00:00+01:00")));
});

test("an Admin's Sponsors show on Home, as a logo from KV or as their name", async ({ page }) => {
	await admin.goto("/admin/sponsors");
	const form = admin.locator("form[data-add]");
	await form.getByLabel("Name").fill("Sample Logo Sponsor");
	await form.getByLabel("Website").fill("https://example.com/sponsor");
	await form.getByLabel(/^Logo/).setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1X1 });
	await form.getByRole("button", { name: "Add Sponsor" }).click();
	await expect(admin.getByRole("status")).toContainText("Added");
	await admin.locator("form[data-add]").getByLabel("Name").fill("Sample Name Sponsor");
	await admin.locator("form[data-add]").getByRole("button", { name: "Add Sponsor" }).click();
	await expect(admin.getByRole("status")).toContainText("Added");

	await admin.locator("form[data-add]").getByLabel("Name").fill("Not an image");
	await admin.locator("form[data-add]").getByLabel(/^Logo/).setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("<html></html>") });
	await admin.locator("form[data-add]").getByRole("button", { name: "Add Sponsor" }).click();
	await expect(admin.getByRole("status")).toContainText("PNG, JPEG, WebP or SVG");

	await page.goto("/");
	const partners = page.locator("#partners");
	const logo = partners.getByRole("img", { name: "Sample Logo Sponsor" });
	await logo.scrollIntoViewIfNeeded();
	await expect(logo).toBeVisible();
	await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1);
	await expect(partners.getByRole("link", { name: "Sample Logo Sponsor" })).toHaveAttribute("href", "https://example.com/sponsor");
	await expect(partners).toContainText("Sample Name Sponsor");
	await expect(partners).not.toContainText("Partners to be announced");
	await expect(partners).not.toContainText("We welcome sponsors");

	const src = (await logo.getAttribute("src"))!;
	const response = await page.request.get(src);
	expect(response.headers()["content-type"]).toBe("image/png");
	expect(response.headers()["cache-control"]).toContain("immutable");
	expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("a tall logo with a website stays inside its tile on Home and the Partners page", async ({ page }) => {
	const tall = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="300" viewBox="0 0 100 300"><rect width="100" height="300" fill="#111"/></svg>');
	await admin.goto("/admin/sponsors");
	const form = admin.locator("form[data-add]");
	await form.getByLabel("Name").fill("Tall Linked Sponsor");
	await form.getByLabel("Website").fill("https://example.com/tall");
	await form.getByLabel(/^Logo/).setInputFiles({ name: "tall.svg", mimeType: "image/svg+xml", buffer: tall });
	await form.getByRole("button", { name: "Add Sponsor" }).click();
	await expect(admin.getByRole("status")).toContainText("Added");

	for (const path of ["/", "/partners"]) {
		await page.goto(path);
		const logo = page.getByRole("img", { name: "Tall Linked Sponsor" });
		await logo.scrollIntoViewIfNeeded();
		await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
		const tile = (await page.locator("li", { has: logo }).boundingBox())!;
		const box = (await logo.boundingBox())!;
		expect(box.y).toBeGreaterThanOrEqual(tile.y);
		expect(box.y + box.height).toBeLessThanOrEqual(tile.y + tile.height + 0.5);
	}

	await admin.goto("/admin/sponsors");
	await admin.locator("summary", { hasText: 'Remove "Tall Linked Sponsor"' }).click();
	await admin.getByRole("button", { name: 'Yes, remove "Tall Linked Sponsor"' }).click();
	await expect(admin.getByRole("status")).toContainText("Removed");
});

test("an edit shows at once where the Admin is, and everywhere else within 60 seconds", async ({ page }) => {
	test.setTimeout(120_000);
	// A copy cached under another URL stands in for another data centre's copy:
	// the Admin's edit purges only the plain page URLs where the Admin is.
	const elsewhere = `/faq?elsewhere=${Date.now()}`;
	expect((await page.request.get(elsewhere)).headers()["x-edge-cache"]).toBe("MISS");
	expect((await page.request.get(elsewhere)).headers()["x-edge-cache"]).toBe("HIT");

	await admin.goto("/admin/faq");
	const entry = admin.locator("li", { has: admin.getByText("Sample question 1?", { exact: true }) });
	await entry.getByText("Edit", { exact: true }).click();
	await entry.getByRole("textbox", { name: "Question", exact: true }).fill("Sample question 1, edited?");
	await entry.getByRole("button", { name: "Save" }).click();
	await expect(admin.getByRole("status")).toContainText("Saved");
	const editedAt = Date.now();

	await page.goto("/faq");
	await expect(page.locator("main")).toContainText("Sample question 1, edited?");

	const stale = await page.request.get(elsewhere);
	expect(await stale.text()).toContain("Sample question 1?");
	await expect
		.poll(async () => (await (await page.request.get(elsewhere)).text()).includes("Sample question 1, edited?"), {
			timeout: 65_000,
			intervals: [2_000],
		})
		.toBe(true);
	expect(Date.now() - editedAt).toBeLessThanOrEqual(62_000);
});

test("removing content takes it off the public pages", async ({ page }) => {
	await admin.goto("/admin/faq");
	// Remove opens a confirm step that names what goes.
	await admin.locator("summary", { hasText: 'Remove "Sample question 2?"' }).click();
	await admin.getByRole("button", { name: 'Yes, remove "Sample question 2?"' }).click();
	await expect(admin.getByRole("status")).toContainText("Removed");
	await admin.goto("/admin/sponsors");
	await admin.locator("summary", { hasText: 'Remove "Sample Logo Sponsor"' }).click();
	await admin.getByRole("button", { name: 'Yes, remove "Sample Logo Sponsor"' }).click();
	await expect(admin.getByRole("status")).toContainText("Removed");

	await page.goto("/");
	await expect(page.locator("#faq")).not.toContainText("Sample question 2?");
	await expect(page.locator("#partners")).not.toContainText("Sample Logo Sponsor");
});
