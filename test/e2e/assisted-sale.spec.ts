import { expect, test, type APIRequestContext, type Browser, type Page, type TestInfo } from "@playwright/test";
import { BOOTSTRAP_ADMINS, emailsLoggedTo, logMark, signInLinkFor } from "./server-log";

const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

// Sign-in links are capped at 30 per UTC day in all, and staff.spec.ts spends
// about 18 of them per run, so this file signs in once per project (one Admin,
// two Reps) and shares the pages. staff.spec.ts uses bootstrap Admin slots 0
// to 3; this file takes slot 4.
test.describe.configure({ mode: "serial" });

const uniqueEmail = (role: string) => `e2e-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

async function newPage(browser: Browser, testInfo: TestInfo): Promise<Page> {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	const page = await context.newPage();
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	return page;
}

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

async function addRep(admin: Page, name: string): Promise<string> {
	const email = uniqueEmail("sale-rep");
	await admin.goto("/admin/staff");
	const form = admin.locator("form", { has: admin.getByRole("button", { name: "Add", exact: true }) });
	await form.getByLabel("Name").fill(name);
	await form.getByLabel("Email").fill(email);
	await form.getByLabel("Role").selectOption({ label: "Rep" });
	await form.getByRole("button", { name: "Add", exact: true }).click();
	await expect(admin.getByRole("status")).toContainText("Added");
	return email;
}

let admin: Page;
let rep: Page;
let otherRep: Page;
// Staff outlive a run and both projects share the server, so each run names its own Rep.
const repName = `Tolu Rep ${Math.random().toString(36).slice(2, 6)}`;

test.beforeAll(async ({ browser }, testInfo) => {
	admin = await newPage(browser, testInfo);
	await signIn(admin, BOOTSTRAP_ADMINS[4 + (testInfo.project.name === "phone" ? 0 : 10)]);
	const repEmail = await addRep(admin, repName);
	const otherEmail = await addRep(admin, "Femi Rep");

	rep = await newPage(browser, testInfo);
	await signIn(rep, repEmail);
	await expect(rep).toHaveURL("/rep");
	otherRep = await newPage(browser, testInfo);
	await signIn(otherRep, otherEmail);
	await expect(otherRep).toHaveURL("/rep");
});

test.afterAll(async () => {
	await rep?.context().close();
	await otherRep?.context().close();
	await admin?.context().close();
});

test("a Rep records an Assisted Sale and sends the Ticket on WhatsApp, and the Ticket page shows the Guest and a QR", async ({
	browser,
}, testInfo) => {
	const guest = `Kemi Test ${Math.random().toString(36).slice(2, 6)}`;

	await rep.goto("/rep");
	await expect(rep.getByRole("heading", { level: 1 })).toHaveText("Assisted Sale");
	await expect(rep.getByText("Would you like to hear about next year's Fit Africa Fest?")).toBeVisible();
	await rep.getByLabel("Guest's name").fill(guest);
	await rep.getByLabel("Phone", { exact: true }).fill("0803 000 0009");
	await rep.getByLabel("Transfer").check();
	await rep.getByLabel("Payment note (optional)").fill("Transfer from Kemi's bank");
	await expect(rep.getByLabel("They said yes")).not.toBeChecked();
	await rep.getByRole("button", { name: "Record sale" }).click();

	await expect(rep).toHaveURL(/\/rep\/sales\/[0-9a-f-]{36}\?recorded=1$/);
	await expect(rep.getByRole("heading", { level: 1 })).toHaveText(guest);
	await expect(rep.getByTestId("sale-summary")).toContainText("Sale recorded. You now owe ₦50,000 more until you hand it over.");
	await expect(rep.getByText("Transfer from Kemi's bank")).toBeVisible();

	const ticketLink = await rep.getByRole("link", { name: "Open Ticket" }).getAttribute("href");
	expect(ticketLink).toMatch(/^http:\/\/localhost:\d+\/t\/[A-Z2-7]{26}$/);
	const whatsapp = await rep.getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href");
	expect(whatsapp).toMatch(/^https:\/\/wa\.me\/2348030000009\?text=/);
	expect(new URL(whatsapp!).searchParams.get("text")).toContain(ticketLink!);

	// Anyone with the link sees the Ticket, signed in or not.
	const holder = await newPage(browser, testInfo);
	const response = await holder.goto(new URL(ticketLink!).pathname);
	expect(response!.status()).toBe(200);
	expect(response!.headers()["cache-control"]).toBe("no-store");
	expect(response!.headers()["referrer-policy"]).toBe("no-referrer");
	await expect(holder.getByText("Guest", { exact: true })).toBeVisible();
	await expect(holder.getByText(guest)).toBeVisible();
	const qr = holder.getByRole("img", { name: "QR code for this Ticket" });
	await expect(qr.locator("svg")).toBeVisible();
	expect(await qr.getAttribute("data-qr")).toBe(ticketLink);
	// Add to calendar carries this Ticket's link, from a file as private as the Ticket page.
	await holder.locator("summary", { hasText: "Add to calendar" }).click();
	const google = new URL((await holder.getByRole("link", { name: "Google Calendar" }).getAttribute("href"))!);
	expect(google.searchParams.get("details")).toContain(ticketLink);
	const icsPath = `${new URL(ticketLink!).pathname}.ics`;
	await expect(holder.getByRole("link", { name: "Apple Calendar or Outlook" })).toHaveAttribute("href", icsPath);
	const ics = await holder.request.get(icsPath);
	expect(ics.status()).toBe(200);
	expect(ics.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
	expect(ics.headers()["cache-control"]).toBe("no-store");
	expect((await ics.text()).replace(/\r\n /g, "")).toContain(`URL:${ticketLink}`);
	const html = await holder.content();
	expect(html).not.toContain("0009");
	expect(html).not.toContain("Transfer from");
	expect(html).not.toContain("static.cloudflareinsights.com");
	await holder.context().close();
});

test("an unknown or malformed Ticket code is not found", async ({ request }) => {
	for (const path of ["/t/AAAAAAAAAAAAAAAAAAAAAAAAAA", "/t/not-a-code", "/t/aaaaaaaaaaaaaaaaaaaaaaaaaa", "/t/AAAAAAAAAAAAAAAAAAAAAAAAAA.ics"]) {
		const response = await request.get(path);
		expect(response.status(), path).toBe(404);
		expect(response.headers()["cache-control"], path).toBe("no-store");
	}
});

test("a Rep sees why a sale was refused and keeps what they typed", async () => {
	await rep.goto("/rep");
	await rep.getByLabel("Guest's name").fill("Kept Name");
	await rep.getByLabel("Phone", { exact: true }).fill("12345");
	await rep.getByLabel("Cash").check();
	await rep.getByRole("button", { name: "Record sale" }).click();

	await expect(rep).toHaveURL("/rep");
	await expect(rep.getByRole("alert")).toContainText("Check the phone number");
	await expect(rep.getByLabel("Guest's name")).toHaveValue("Kept Name");
	await expect(rep.getByLabel("Phone", { exact: true })).toHaveValue("12345");
	await expect(rep.getByLabel("Phone", { exact: true })).toHaveAttribute("aria-invalid", "true");
});

test("a Rep cannot open another Rep's sale", async () => {
	await rep.goto("/rep");
	await rep.getByLabel("Guest's name").fill("Private Guest");
	await rep.getByLabel("Phone", { exact: true }).fill("0803 000 0010");
	await rep.getByLabel("Cash").check();
	await rep.getByRole("button", { name: "Record sale" }).click();
	await expect(rep).toHaveURL(/\/rep\/sales\//);
	const salePath = new URL(rep.url()).pathname;

	const response = await otherRep.goto(salePath);
	expect(response!.status()).toBe(404);
	await expect(otherRep.getByText("Private Guest")).toHaveCount(0);
});

test("a Rep sees only their own sales and what they owe, and an Admin's Handovers bring it to zero", async () => {
	// The tests above recorded two sales for this Rep and none for the other.
	await rep.goto("/rep/sales");
	await expect(rep.getByTestId("owed")).toHaveText("₦100,000");
	await expect(rep.getByRole("link", { name: "Private Guest" })).toBeVisible();
	await otherRep.goto("/rep/sales");
	await expect(otherRep.getByTestId("owed")).toHaveText("₦0");
	await expect(otherRep.getByText("Private Guest")).toHaveCount(0);

	// Only an Admin records a Handover or reads the audit log.
	for (const path of ["/admin/handovers", "/admin/audit"]) {
		expect((await rep.goto(path))!.status(), path).toBe(403);
	}

	await admin.goto("/admin/handovers");
	const repId = await admin.locator("select[name=repId] option", { hasText: repName }).getAttribute("value");
	const record = async (amount: string, note: string) => {
		await admin.getByLabel("Whose money").selectOption(repId!);
		await admin.getByLabel("Amount in naira").fill(amount);
		await admin.getByLabel("Note").fill(note);
		await admin.getByRole("button", { name: "Record Handover" }).click();
	};

	await record("130,000", "Too much");
	await expect(admin.getByRole("alert")).toContainText("more than they owe (₦100,000)");

	await record("50,000", "Guest paid Bimpe directly by transfer");
	await expect(admin.getByRole("status")).toHaveText(`Handover recorded. ${repName} now owes ₦50,000.`);
	await rep.goto("/rep/sales");
	await expect(rep.getByTestId("owed")).toHaveText("₦50,000");

	await record("₦50000", "Cash to Bimpe");
	await expect(admin.getByRole("status")).toHaveText(`Handover recorded. ${repName} now owes ₦0.`);
	await rep.goto("/rep/sales");
	await expect(rep.getByTestId("owed")).toHaveText("₦0");

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Guest paid Bimpe directly by transfer").first()).toBeVisible();
});

/** Runs the minute cron, as Cloudflare would, until `done` holds (the outbox sends one email a run). */
async function runMinuteCronUntil(request: APIRequestContext, done: () => Promise<boolean>): Promise<void> {
	for (let run = 0; run < 10; run++) {
		const response = await request.get("/cdn-cgi/local/scheduled?cron=*+*+*+*+*");
		expect(response.ok()).toBe(true);
		if (await done()) return;
	}
	throw new Error("the minute cron never sent the email");
}

test("a Ticket with an email address is emailed by the minute cron, and the Rep can resend it", async ({ request }) => {
	const email = uniqueEmail("guest");
	await rep.goto("/rep");
	await rep.getByLabel("Guest's name").fill("Mail Test");
	await rep.getByLabel("Phone", { exact: true }).fill("0803 000 0011");
	await rep.getByLabel("Email (optional)", { exact: true }).fill(email);
	await rep.getByLabel("Cash").check();
	await rep.getByRole("button", { name: "Record sale" }).click();
	await expect(rep).toHaveURL(/\/rep\/sales\//);
	const code = new URL((await rep.getByRole("link", { name: "Open Ticket" }).getAttribute("href"))!).pathname.slice(3);
	const emails = rep.getByRole("region", { name: "Ticket email" });
	await expect(emails).toContainText("Email queued");

	// With no RESEND_API_KEY the Worker logs the email instead of sending it.
	const mark = await logMark();
	await runMinuteCronUntil(request, async () =>
		(await emailsLoggedTo(email, mark)).some((text) => text.includes(`/t/${code}`)),
	);
	await rep.reload();
	await expect(emails).toContainText("Email sent");

	await emails.getByRole("button", { name: "Resend email" }).click();
	await expect(rep.getByRole("status")).toContainText("Ticket email queued");
	await expect(emails).toContainText("Email queued");
	const again = await logMark();
	await runMinuteCronUntil(request, async () => (await emailsLoggedTo(email, again)).length > 0);
});

// Promoter Codes (docs/specs/promoter-codes.md) end to end, with the Admin and
// Rep signed in above, so they spend no more of the day's sign-in links: an
// Admin makes a code, a Guest pays with it on the local fake Paystack, the
// form applies and removes codes, the Rep sells with one, and the Promoter's
// private link shows totals only.
const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
let code = "";

test("an Admin adds a Promoter and gets a code made from its name", async () => {
	await admin.goto("/admin/promoters");
	const form = admin.locator("form[data-add]");
	await form.getByLabel("Name", { exact: true }).fill(`Ekorun ${tag}`);
	// The empty Code field shows the code the name will make, before anything is saved.
	await expect(form.getByLabel(/^Code/)).toHaveAttribute("placeholder", `EKORUN${tag}`);
	await form.getByLabel(/Percent off/).fill("10");
	await form.getByLabel("Tickets it covers").fill("5");
	await form.getByLabel(/Contact name/).fill("Private Contact");
	await form.getByRole("button", { name: "Add Promoter" }).click();

	await expect(admin.getByRole("status")).toContainText("Promoter added");
	code = `EKORUN${tag}`;
	await expect(admin.locator("code", { hasText: code })).toBeVisible();
});

test("a Guest from the club's link sees the discounted price, pays it, and the Ticket says so", async ({ page }) => {
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	await page.goto(`/register?for=rave&code=${code}`);
	await expect(page.getByRole("status").filter({ hasText: `Code ${code}` })).toContainText("10% off your ticket");
	// ₦50,000 less 10%, and Paystack's fee on ₦45,000.
	await expect(page.locator(".sum s")).toHaveText("was ₦50,000");
	await expect(page.locator(".sum .row").first()).toContainText("₦45,000");

	await page.getByLabel("Full name", { exact: true }).fill(`Code Guest ${tag}`);
	await page.getByLabel("Phone", { exact: true }).fill("0803 000 0950");
	await page.getByLabel("Email", { exact: true }).fill("e2e-code-guest@example.test");
	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	await page.getByRole("button", { name: "Pay ₦45,847" }).click();
	await expect(page.locator("[data-amount]")).toHaveText("4584700");
	await page.getByRole("button", { name: "Pay", exact: true }).click();
	await expect(page).toHaveURL(/\/register\/done\?/);

	await page.getByRole("link", { name: `Open ticket for Code Guest ${tag}` }).click();
	await expect(page.getByTestId("paid-with-code").locator("dd")).toHaveText(`₦45,000 with code ${code}`);
});

test("the form applies a typed code, removes it, and explains a code it cannot use", async ({ page }) => {
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	await page.goto("/register?for=rave");
	await page.getByLabel("Full name", { exact: true }).fill("Kept Name");
	await page.getByLabel(/Have a code/).fill(code.toLowerCase());
	await page.getByRole("button", { name: "Apply" }).click();

	await expect(page.getByLabel("Full name", { exact: true })).toHaveValue("Kept Name");
	await expect(page.locator(".sum .row").first()).toContainText("₦45,000");
	await page.getByRole("button", { name: "Remove code" }).click();
	await expect(page.locator(".sum s")).toHaveCount(0);
	await expect(page.locator(".sum .row").first()).toContainText("₦50,000");

	await page.getByLabel(/Have a code/).fill("NOSUCHCODE");
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.locator("#code-error")).toContainText("We don't recognise that code");
	await expect(page.locator(".sum .row").first()).toContainText("₦50,000");
});

test("Pay with a code that was typed but not applied shows the new price first and charges nothing", async ({ page }) => {
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	await page.goto("/register?for=rave");
	await page.getByLabel("Full name", { exact: true }).fill("Unseen Price");
	await page.getByLabel("Phone", { exact: true }).fill("0803 000 0952");
	await page.getByLabel("Email", { exact: true }).fill("e2e-unseen@example.test");
	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await page.getByLabel(/Have a code/).fill(code);
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	// Enter in a field pays, rather than pressing Apply.
	await page.getByLabel("Email", { exact: true }).press("Enter");

	await expect(page).toHaveURL(/\/register\?for=rave/);
	await expect(page.locator("[data-price-check]")).toContainText("Check the new price below, then press Pay.");
	await expect(page.locator(".sum .row").first()).toContainText("₦45,000");
	await expect(page.getByRole("button", { name: "Pay ₦45,847" })).toBeVisible();
});

test("an Assisted Sale with the code collects the discounted price and counts for the Promoter", async () => {
	await rep.goto("/rep");
	await rep.getByLabel("Guest's name").fill(`Rep Code Guest ${tag}`);
	await rep.getByLabel("Phone", { exact: true }).fill("0803 000 0951");
	await rep.getByLabel("Cash").check();
	await rep.getByLabel("Promoter Code").fill(code);
	await rep.getByRole("button", { name: "Apply" }).click();
	await expect(rep.getByRole("status").filter({ hasText: code })).toContainText("Collect ₦45,000");
	await expect(rep.getByLabel("Guest's name")).toHaveValue(`Rep Code Guest ${tag}`);
	await rep.getByRole("button", { name: "Record sale" }).click();

	await expect(rep).toHaveURL(/\/rep\/sales\/[0-9a-f-]{36}\?recorded=1$/);
	await expect(rep.getByTestId("sale-summary")).toContainText("₦45,000");
});

test("a Rep who records with a code not yet applied sees the price first, and can remove the code", async () => {
	await rep.goto("/rep");
	await rep.getByLabel("Guest's name").fill(`Unapplied ${tag}`);
	await rep.getByLabel("Phone", { exact: true }).fill("0803 000 0954");
	await rep.getByLabel("Cash").check();
	await rep.getByLabel("Promoter Code").fill(code);
	await rep.getByRole("button", { name: "Record sale" }).click();

	await expect(rep).toHaveURL("/rep");
	await expect(rep.getByRole("alert")).toContainText(`The sale was not recorded yet. With code ${code}, collect ₦45,000`);
	await rep.getByRole("button", { name: "Remove code" }).click();
	await expect(rep.getByLabel("Promoter Code")).toHaveValue("");
	await expect(rep.getByLabel("Guest's name")).toHaveValue(`Unapplied ${tag}`);
	await expect(rep.getByText("Collect ₦50,000 in cash or by transfer")).toBeVisible();
});

test("Home from a club's link names the club, credits its free sign-ups, and carries the code to the ticket", async ({ page }) => {
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	await page.goto(`/?code=${code.toLowerCase()}`);
	await expect(page.locator("[data-invite]")).toHaveText(`Invited by Ekorun ${tag}`);
	await expect(page.locator(".night-link").filter({ visible: true })).toHaveAttribute("href", `/register?for=rave&code=${code}#rave`);

	const form = page.locator("[data-home-sign-up]");
	await form.getByLabel("Full name", { exact: true }).fill(`Invited ${tag}`);
	// One adult pass per phone, and both projects run this: each takes its own number.
	await form.getByLabel("Phone", { exact: true }).fill(`0803 ${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`);
	await form.getByLabel("Email", { exact: true }).fill(`e2e-invited-${tag.toLowerCase()}@example.test`);
	await form.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(form.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	await form.getByRole("button", { name: "Sign up free" }).click();
	await expect(page).toHaveURL(/\/t\/[A-Z2-7]{26}$/);
	// The pass's way to the after party brings the club's code with it.
	await page.getByRole("link", { name: /I'm in for the rave/ }).click();
	await expect(page.getByRole("status").filter({ hasText: `Code ${code}` })).toContainText("10% off your ticket");

	await admin.goto("/admin/promoters");
	await expect(admin.locator("li", { has: admin.locator("code", { hasText: code }) })).toContainText("1 Free Workout Pass");
	// A plain Home link names nobody.
	await page.goto("/");
	await expect(page.locator("[data-invite]")).toHaveCount(0);
});

test("the Promoter's private link shows its totals and no Guest's or contact's details", async ({ page }) => {
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	await admin.goto("/admin/promoters");
	const entry = admin.locator("li", { has: admin.locator("code", { hasText: code }) });
	await expect(entry).toContainText("2 of 5 tickets paid");
	await entry.locator("summary", { hasText: "Links to send" }).click();
	const privateLink = await entry.getByLabel(/Private link/).inputValue();

	const response = await page.goto(new URL(privateLink).pathname);
	expect(response!.headers()["x-robots-tag"]).toBe("noindex, nofollow");
	expect(response!.headers()["cache-control"]).toBe("no-store");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Ekorun ${tag}`);
	await expect(page.locator(".numbers")).toContainText("Tickets paid2");
	await expect(page.locator("body")).not.toContainText("Code Guest");
	await expect(page.locator("body")).not.toContainText("Private Contact");

	expect((await page.goto(`/promoter/${"0".repeat(40)}`))!.status()).toBe(404);
});
