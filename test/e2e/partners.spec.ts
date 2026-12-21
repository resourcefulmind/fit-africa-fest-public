import { expect, test, type Page } from "@playwright/test";
import { lagosLongDate } from "../../src/lib/lagos-time";
import { e2eDeadline } from "./e2e-dates";
import { logMark, SERVER_LOG } from "./server-log";
import { adminSlot, blockBeacon, signIn } from "./staff-session";
import { readFile } from "node:fs/promises";

// Stay, Partners (with its enquiry form) and Terms and Privacy. The e2e server
// uses Cloudflare's always-pass Turnstile test keys (playwright.config.ts), so
// the widget solves itself and the server's siteverify call passes.

test.beforeEach(async ({ page }) => blockBeacon(page));

test("Partners lists the kinds of support welcomed, with an enquiry form protected by Turnstile", async ({ page }) => {
	await page.goto("/partners");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Partners");
	const support = page.locator("[data-support] li");
	await expect(support).toHaveCount(4);
	await expect(support.locator("h3")).toHaveText(["Sponsorship", "Drinks", "Services", "Vendor stalls"]);

	const form = page.locator("form[data-enquiry]");
	await expect(form.getByLabel("Your name")).toBeVisible();
	await expect(form.getByLabel("Email")).toBeVisible();
	await expect(form.getByLabel(/^Phone/)).toBeVisible();
	await expect(form.getByLabel(/^Organisation/)).toBeVisible();
	await expect(form.getByRole("radio")).toHaveCount(3);
	await expect(form.getByLabel(/^Tell us more/)).toBeVisible();
	await expect(form.locator(".cf-turnstile")).toHaveAttribute("data-action", "partners");
	// Turnstile loads only as the form comes near, so its script stays off the first paint.
	await form.scrollIntoViewIfNeeded();
	await expect(form.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	await expect(page.locator('script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]')).toHaveAttribute("src", /[?&]render=explicit\b/);
	// One action per page: the enquiry, so no ticket call in the page itself.
	await expect(page.getByRole("main").getByRole("link", { name: /^(Get a ticket|Sign up free)$/ })).toHaveCount(0);
});

test("an enquiry with mistakes is refused, saying what to fix, and keeps what was typed", async ({ page }) => {
	await page.goto("/partners");
	const form = page.locator("form[data-enquiry]");
	await form.getByLabel("Your name").fill("Sample Person");
	await form.getByLabel("Email").fill("not-an-email");
	await form.getByLabel(/^Tell us more/).fill("Sample message.");
	await form.getByRole("radio", { name: "Vendor" }).check();

	// Skip the browser's own checks to see the server's answer.
	await form.evaluate((f: HTMLFormElement) => (f.noValidate = true));
	await form.getByRole("button", { name: "Send enquiry" }).click();

	await expect(page.getByRole("alert")).toContainText("Enter an email address we can reply to.");
	// Focus moves to the summary and the title says so, so a screen reader announces the refusal.
	await expect(page.getByRole("alert")).toBeFocused();
	await expect(page).toHaveTitle(/^Error: Partners/);
	await expect(page.locator("form[data-enquiry]").getByLabel("Your name")).toHaveValue("Sample Person");
	await expect(page.locator("form[data-enquiry]").getByRole("radio", { name: "Vendor" })).toBeChecked();
	await expect(page.locator("form[data-enquiry]").getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
});

test("Terms and Privacy state the Change Deadline, data use, the Mailing List and that details are kept", async ({ page }) => {
	await page.goto("/terms");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Terms and Privacy");
	const terms = page.locator("#terms");
	await expect(terms).not.toContainText("not refundable");
	await expect(terms).toContainText(lagosLongDate(e2eDeadline() - 1));
	await expect(terms).toContainText("must be 18 or over");
	await expect(terms).toContainText("our finance lead returns that payment to you");
	await expect(terms).not.toContainText("14 days");
	const privacy = page.locator("#privacy");
	await expect(privacy).toContainText("data controller");
	await expect(privacy.getByRole("link", { name: "hello@fitafricafest.com" }).first()).toHaveAttribute(
		"href",
		"mailto:hello@fitafricafest.com",
	);
	await expect(privacy).toContainText("Paystack");
	await expect(privacy).toContainText("Mailing List");
	await expect(privacy).toContainText("unticked");
	await expect(privacy).toContainText("We keep the details of every Guest");
	await expect(page.getByRole("main")).not.toContainText("31 January 2027");
	await expect(page.getByRole("main")).not.toContainText("TODO");
	await expect(page.getByRole("contentinfo").getByRole("link", { name: "Terms and Privacy" })).toHaveAttribute("href", "/terms");
});

test("the Admin pages for Partners and Stay are for Admins only", async ({ request }) => {
	for (const path of ["/admin/partners", "/admin/stay"]) {
		const response = await request.get(path, { maxRedirects: 0 });
		expect(response.status(), path).toBe(303);
		expect(response.headers()["location"], path).toBe("/signin");
	}
});

// One Admin edits the site settings every public page reads, so these run in
// order on the desktop project only, with one sign-in.
test.describe("with an Admin", () => {
	test.describe.configure({ mode: "serial" });
	let admin: Page;

	test.beforeAll(async ({ browser }, testInfo) => {
		test.skip(testInfo.project.name !== "desktop", "site settings edits run once, on desktop");
		admin = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
		await blockBeacon(admin);
		await signIn(admin, adminSlot(testInfo, 6));
	});

	test.afterAll(async () => admin?.close());

	test("before the hotel or an Admin confirms anything, Stay still reads well", async ({ page }) => {
		await page.goto("/stay");

		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Accommodation");
		const venue = page.locator("[data-venue]");
		await expect(venue).toContainText("Welcome Centre Hotels");
		await expect(venue).toContainText("70 Airport Road, Orile Oshodi");
		await expect(venue.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\//);
		await expect(page.locator("[data-directions]")).toHaveCount(0);
		const offer = page.locator("[data-offer]");
		await expect(offer).toContainText("night of Saturday 5 December");
		await expect(offer).toContainText("The Deluxe Suite price is coming soon.");
		await expect(page.locator("[data-early-checkin]")).toHaveCount(0);
		await expect(page.getByRole("link", { name: "Sign up free" }).filter({ visible: true }).last()).toHaveAttribute("href", "/register?for=sweat#sweat");
		await expect(page.getByRole("link", { name: "Get a ticket" }).filter({ visible: true }).last()).toHaveAttribute("href", "/register?for=rave#rave");
	});

	test("an Admin's directions and confirmed early check-in show on Stay", async ({ page }) => {
		await admin.goto("/admin/stay");
		await admin.getByLabel("Directions").fill("Sample directions, first paragraph.\n\nSample second paragraph.");
		await admin.getByLabel(/^Early check-in/).fill("Sample early check-in offer.");
		await admin.getByRole("button", { name: "Save" }).click();
		await expect(admin.getByRole("status")).toContainText("Saved");

		await page.goto("/stay");
		await expect(page.locator("[data-directions] p")).toHaveText(["Sample directions, first paragraph.", "Sample second paragraph."]);
		await expect(page.locator("[data-early-checkin]")).toContainText("Sample early check-in offer.");

		await admin.getByLabel(/^Early check-in/).fill("");
		await admin.getByRole("button", { name: "Save" }).click();
		await expect(admin.getByRole("status")).toContainText("Saved");
		await page.goto("/stay");
		await expect(page.locator("[data-early-checkin]")).toHaveCount(0);
	});

	test("an enquiry is saved for Admins and emailed through Email Routing to the addresses in Admin settings", async ({ page }) => {
		await admin.goto("/admin/partners");
		await admin.getByLabel("Addresses").fill("partners-inbox-1@example.test\npartners-inbox-2@example.test");
		await admin.getByRole("button", { name: "Save addresses" }).click();
		await expect(admin.getByRole("status")).toContainText("Saved");

		const mark = await logMark();
		const message = `Sample enquiry ${Date.now()}.`;
		await page.goto("/partners");
		const form = page.locator("form[data-enquiry]");
		await form.getByLabel("Your name").fill("Sample Partner");
		await form.getByLabel("Email").fill("sample.partner@example.test");
		await form.getByLabel(/^Organisation/).fill("Sample Drinks Ltd");
		await form.getByRole("radio", { name: "Sponsor" }).check();
		await form.getByLabel(/^Tell us more/).fill(message);
		await expect(form.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
		await form.getByRole("button", { name: "Send enquiry" }).click();

		await expect(page.getByRole("status")).toContainText("Thanks. Your enquiry is with the Organising Committee");

		await expect(async () => {
			await admin.goto("/admin/partners");
			const row = admin.locator("[data-enquiry-id]").filter({ hasText: message });
			await expect(row).toContainText("Sample Partner");
			await expect(row).toContainText("sample.partner@example.test");
			await expect(row).toContainText("Sample Drinks Ltd");
			await expect(row).toContainText("Sponsor");
			await expect(row.locator("[data-email-status]")).toHaveText("Sent to the team");
		}).toPass({ timeout: 15_000 });

		// The local send_email binding writes each message to an .eml file and logs its path instead of sending it.
		const log = (await readFile(SERVER_LOG, "utf8")).slice(mark);
		const files = [...log.matchAll(/^\s*Email: (\S+\.eml)$/gm)].map((m) => m[1]);
		const emails = await Promise.all(files.map((file) => readFile(file, "utf8")));
		expect(emails.map((e) => e.match(/^To: (.+)$/m)?.[1].trim()).sort()).toEqual(["partners-inbox-1@example.test", "partners-inbox-2@example.test"]);
		for (const email of emails) {
			expect(email).toMatch(/^From: Fit Africa Fest <partners@fitafricafest\.com>$/m);
			expect(email).toMatch(/^Reply-To: sample\.partner@example\.test$/m);
		}
	});

	// The enquiry above is the only one stored in a run (the e2e reset empties the table).
	test("the Admin home counts the enquiry as new until an Admin marks it handled", async () => {
		await admin.goto("/admin");
		const needs = admin.getByTestId("needs-action");
		const item = needs.getByRole("link", { name: /New Partner enquiry/ });
		await expect(item).toContainText("1");
		await expect(item).toContainText("1 about sponsoring; the latest came in today at");
		await expect(admin.getByRole("navigation", { name: "Admin", exact: true }).getByRole("link", { name: "Partner enquiries, 1 new" })).toBeVisible();

		await item.click();
		await expect(admin).toHaveURL("/admin/partners");
		const row = admin.locator("[data-enquiry-id]").filter({ hasText: "Sample Drinks Ltd" });
		await row.getByRole("button", { name: "Mark handled: Sample Partner" }).click();
		await expect(admin.getByRole("status")).toHaveText("Marked handled. It no longer counts as new on the Admin home.");
		await expect(row).toContainText("Handled: marked by");
		await expect(row.getByRole("button", { name: /Mark handled/ })).toHaveCount(0);

		await admin.goto("/admin");
		// Either its own "none" row, or the all-clear sentence when nothing else needs action either.
		await expect(needs).toContainText(/No new Partner enquiries|no Partner enquiries are waiting/);
		await expect(needs.getByRole("link", { name: /New Partner enquir/ })).toHaveCount(0);
		await expect(admin.getByRole("navigation", { name: "Admin", exact: true }).getByRole("link", { name: "Partner enquiries", exact: true })).toBeVisible();
		await admin.goto("/admin/audit");
		await expect(admin.getByText("Partner enquiry marked handled").first()).toBeVisible();
	});
});
