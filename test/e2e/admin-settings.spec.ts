import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { lagosLongDate, lagosTime } from "../../src/lib/lagos-time";
import { e2eDeadline, e2eLastChangeDay } from "./e2e-dates";
import { adminSlot, blockBeacon, signIn } from "./staff-session";

// The settings are shared by every spec, so these steps (the Change Deadline
// above all) run in order in their own project, after phone and desktop have
// finished (playwright.config.ts), and put back what they
// change; the phone layout is checked by resizing the same page. One Admin
// (slot 17), signed in once: one sign-in link per run, which matters because
// a full run spends close to the 30 a day. The e2e server resets the settings
// row before each run (playwright.config.ts).
test.describe.configure({ mode: "serial" });

let admin: Page;

test.beforeAll(async ({ browser }, testInfo) => {
	test.skip(testInfo.project.name !== "settings", "changes shared settings: the settings project only");
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	admin = await context.newPage();
	await blockBeacon(admin);
	await signIn(admin, adminSlot(testInfo, 7));
});

test.afterAll(async () => {
	// Rooms back to "not offered" (no room price), as the e2e server's reset leaves them. The
	// Room Block stays at the five rooms the room tests paid for, since it cannot drop below them.
	if (admin) await saveRooms("", String(ROOMS_PAID), "");
	await admin?.context().close();
});

const tag = () => Math.random().toString(36).slice(2, 6);

/** Records an Assisted Sale as the signed-in Admin and returns its Registration id. */
async function sell(name: string, phone = "0803 000 0061"): Promise<string> {
	await admin.goto("/rep");
	await admin.getByLabel("Guest's name").fill(name);
	await admin.getByLabel("Phone", { exact: true }).fill(phone);
	await admin.getByLabel("Cash").check();
	await admin.getByRole("button", { name: "Record sale" }).click();
	await expect(admin).toHaveURL(/\/rep\/sales\/[0-9a-f-]{36}\?recorded=1$/);
	return new URL(admin.url()).pathname.split("/").at(-1)!;
}

/** A signed-out visitor's page, for the public forms. */
async function guestPage(browser: Browser, testInfo: TestInfo): Promise<Page> {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	const page = await context.newPage();
	await blockBeacon(page);
	return page;
}

async function saveRooms(price: string, block: string, lastDay: string) {
	await admin.goto("/admin/settings");
	await admin.getByLabel("Room price (naira)").fill(price);
	await admin.getByLabel("Room Block").fill(block);
	await admin.getByLabel("Room Cut-off").fill(lastDay);
	await admin.getByRole("button", { name: "Save Accommodation" }).click();
	await expect(admin.getByRole("status")).toHaveText(/Accommodation saved|Nothing changed/);
}

/** The last day before today in Lagos, as YYYY-MM-DD. */
const yesterdayInLagos = () => new Date(Date.now() + 3_600_000 - 86_400_000).toISOString().slice(0, 10);

async function setLastChangeDay(page: Page, day: string) {
	await page.goto("/admin/settings");
	await page.getByLabel("Change Deadline").fill(day);
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByRole("status")).toHaveText(/Settings saved|Nothing changed/);
}

test("the settings, guest list and guest page fit a phone, reached from Admin", async () => {
	const id = await sell(`Phone Width ${tag()}`);
	const desktop = admin.viewportSize()!;
	// Pixel 7's CSS viewport.
	await admin.setViewportSize({ width: 412, height: 839 });
	const fits = () => admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	try {
		// On a phone the side menu gives way to the bottom bar, whose More opens every Admin page.
		await admin.goto("/admin");
		const bar = admin.getByRole("navigation", { name: "Admin shortcuts" });
		await expect(bar.getByRole("link")).toHaveText(["Home", "People", "Handovers", "Refunds"]);
		await expect(bar.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
		await expect(admin.getByRole("navigation", { name: "Admin", exact: true })).toBeHidden();
		expect(await fits()).toBe(true);
		await admin.setViewportSize({ width: 360, height: 740 });
		expect(await fits()).toBe(true);
		await admin.setViewportSize({ width: 412, height: 839 });

		await bar.getByRole("button", { name: "More" }).click();
		const sheet = admin.locator("#more");
		await expect(sheet.getByText("All Admin pages")).toBeVisible();
		await sheet.getByRole("link", { name: "Settings" }).click();
		await expect(admin.getByRole("heading", { level: 1 })).toHaveText("Settings");
		await expect(admin.getByLabel("Places")).toBeVisible();
		await expect(admin.getByLabel("Change Deadline")).toBeVisible();
		expect(await fits()).toBe(true);

		await bar.getByRole("link", { name: "People" }).click();
		await expect(bar.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
		const exportLink = admin.getByRole("link", { name: "Export the guest list (CSV)" });
		await expect(exportLink).toBeVisible();
		// A link drawn as a button keeps ink text on its neon fill, not neon on neon.
		const [text, fill] = await exportLink.evaluate((a) => [getComputedStyle(a).color, getComputedStyle(a).backgroundColor]);
		expect(text).not.toBe(fill);
		expect(await fits()).toBe(true);

		await admin.goto(`/admin/guests/${id}`);
		await expect(admin.getByRole("button", { name: "Add Plus-One" })).toBeVisible();
		expect(await fits()).toBe(true);
	} finally {
		await admin.setViewportSize(desktop);
	}
});

test("an Admin saves the sales opening time, read back in Lagos time", async () => {
	await admin.goto("/admin/settings");
	// Both times are in the past, so register.spec.ts, running alongside, always finds online sales open.
	await admin.getByLabel("Sales open").fill("2026-10-01T09:30");
	await admin.getByRole("button", { name: "Save settings" }).click();

	await expect(admin.getByRole("status")).toHaveText("Settings saved.");
	await expect(admin.getByLabel("Sales open")).toHaveValue("2026-10-01T09:30");

	await admin.getByLabel("Sales open").fill("2026-10-01T00:00");
	await admin.getByRole("button", { name: "Save settings" }).click();
	await expect(admin.getByRole("status")).toHaveText("Settings saved.");
	await admin.goto("/admin/audit");
	await expect(admin.getByText("Setting changed").first()).toBeVisible();
});

test("the Admin dashboard counts Sweat Passes apart from Places, and an Admin downloads them", async () => {
	await admin.goto("/admin");
	await expect(admin.getByTestId("sweat-passes")).toContainText(/Free Workout Passes: \d+/);
	await expect(admin.getByTestId("sweat-passes")).toContainText("They are free and take no Place.");
	const link = admin.getByTestId("sweat-passes").getByRole("link", { name: "Download them (CSV)" });
	await expect(link).toHaveAttribute("href", "/admin/sweat-passes.csv");

	const csv = await admin.request.get("/admin/sweat-passes.csv");
	expect(csv.status()).toBe(200);
	expect(csv.headers()["content-disposition"]).toMatch(/^attachment; filename="fit-africa-fest-sweat-passes-\d{4}-\d{2}-\d{2}\.csv"$/);
	expect((await csv.text()).split("\r\n")[0]).toBe('\uFEFF"Name","Phone","Email","Under 18","Status","Mailing List","Signed up (Lagos time)"');
});

test("an Admin sets who the WhatsApp reply names, and a sale's official message waits until WhatsApp is set up", async () => {
	await admin.goto("/admin/settings");
	await expect(admin.locator("#reply-now")).toContainText("For help, email hello@fitafricafest.com.");
	await admin.getByLabel("Name for help").fill("Opeyemi");
	await admin.getByLabel("Their WhatsApp number").fill("0803 000 0199");
	await admin.getByRole("button", { name: "Save WhatsApp reply" }).click();
	await expect(admin.getByRole("status")).toHaveText("WhatsApp reply saved.");
	await expect(admin.locator("#reply-now")).toContainText("message Opeyemi on WhatsApp: wa.me/2348030000199 or email hello@fitafricafest.com.");

	// Back to email only, as the e2e server started.
	await admin.getByLabel("Name for help").fill("");
	await admin.getByLabel("Their WhatsApp number").fill("");
	await admin.getByRole("button", { name: "Save WhatsApp reply" }).click();
	await expect(admin.getByRole("status")).toHaveText("WhatsApp reply saved.");

	const id = await sell(`WhatsApp ${tag()}`, "0803 000 0068");
	await admin.goto(`/rep/sales/${id}`);
	await expect(admin.getByTestId("whatsapp-status")).toHaveText("Waiting: WhatsApp is not set up yet");
});

test("an Admin changes the Instagram and TikTok accounts, and the footer and the Wristband addresses follow", async ({ page }) => {
	await blockBeacon(page);
	await admin.goto("/admin/settings");
	await expect(admin.getByLabel("Instagram", { exact: true })).toHaveValue("@fitnessfirsf1");
	await expect(admin.getByLabel("TikTok", { exact: true })).toHaveValue("@fitnessfestf1");

	await admin.getByLabel("TikTok", { exact: true }).fill("https://www.instagram.com/fitafricafest");
	await admin.getByRole("button", { name: "Save Instagram and TikTok" }).click();
	await expect(admin.getByRole("alert")).toContainText("Enter the TikTok handle, for example @fitafricafest, or the profile link, or leave it empty.");

	await admin.getByLabel("Instagram", { exact: true }).fill("https://www.instagram.com/FitAfricaFest?utm_source=qr");
	await admin.getByLabel("TikTok", { exact: true }).fill("");
	await admin.getByRole("button", { name: "Save Instagram and TikTok" }).click();
	await expect(admin.getByRole("status")).toHaveText("Instagram and TikTok saved. The public pages show them within a minute.");
	await expect(admin.getByLabel("Instagram", { exact: true })).toHaveValue("@fitafricafest");

	await page.goto("/faq");
	const social = page.getByRole("list", { name: "Fit Africa Fest on social media" });
	await expect(social.getByRole("link")).toHaveText(["Instagram @fitafricafest"]);
	const tiktok = await page.request.get("/tiktok", { maxRedirects: 0 });
	expect(tiktok.headers()["location"]).toBe("/");

	// Back to the accounts the e2e server started with.
	await admin.getByLabel("Instagram", { exact: true }).fill("@fitnessfirsf1");
	await admin.getByLabel("TikTok", { exact: true }).fill("@fitnessfestf1");
	await admin.getByRole("button", { name: "Save Instagram and TikTok" }).click();
	await expect(admin.getByRole("status")).toHaveText("Instagram and TikTok saved. The public pages show them within a minute.");
});

test("after the first paid sale the price is locked, and a forged new price is refused", async () => {
	await sell(`Price Lock ${tag()}`);

	await admin.goto("/admin/settings");
	const price = admin.getByLabel("Price in naira");
	await expect(price).toBeDisabled();
	await expect(admin.getByText("Locked: a Registration is paid")).toBeVisible();

	// A tampered form sends a new price anyway: the server refuses the whole save.
	await price.evaluate((input: HTMLInputElement) => {
		input.disabled = false;
		input.value = "55,000";
	});
	await admin.getByLabel("Places").fill("150");
	await admin.getByRole("button", { name: "Save settings" }).click();

	await expect(admin.getByRole("alert")).toContainText("A Registration is paid, so the price stays at ₦50,000.");
	await admin.goto("/admin/settings");
	await expect(price).toHaveValue("50000");
	await expect(admin.getByLabel("Places")).toHaveValue("200");
});

test("an Admin changes a Guest's name, adds a Plus-One, then swaps them for someone else", async () => {
	const guest = `Rename Me ${tag()}`;
	const renamed = `Renamed Guest ${tag()}`;
	const first = `First Plus ${tag()}`;
	const second = `Second Plus ${tag()}`;
	await sell(guest);

	await admin.goto("/admin/guests");
	await admin.getByLabel("Find someone").fill(guest);
	await admin.getByRole("button", { name: "Search" }).click();
	await admin.getByRole("link", { name: guest }).click();
	await expect(admin.getByText(`Names, phones, emails and Plus-Ones can change until ${lagosTime(e2eDeadline() - 1)}.`)).toBeVisible();

	await admin.getByLabel("Guest's name").fill(renamed);
	await admin.getByRole("button", { name: "Change Guest's name" }).click();
	await expect(admin.getByRole("status")).toContainText("Guest's name changed");
	await expect(admin.getByRole("heading", { level: 1 })).toHaveText(renamed);
	const guestLink = await admin.getByRole("link", { name: `Open Ticket for ${renamed}` }).getAttribute("href");
	await admin.goto(guestLink!);
	await expect(admin.getByText(renamed)).toBeVisible();
	await admin.goBack();

	const addForm = admin.getByRole("form", { name: "Add a Plus-One" });
	await addForm.getByLabel("Name").fill(first);
	await addForm.getByLabel("Phone").fill("0803 000 0062");
	await addForm.getByRole("button", { name: "Add Plus-One" }).click();
	await expect(admin.getByRole("status")).toContainText("Plus-One added");
	const whatsapp = await admin.getByRole("link", { name: `Send on WhatsApp to ${first}` }).getAttribute("href");
	expect(whatsapp).toMatch(/^https:\/\/wa\.me\/2348030000062\?text=/);
	const firstLink = (await admin.getByRole("link", { name: `Open Ticket for ${first}` }).getAttribute("href"))!;

	const swapForm = admin.getByRole("form", { name: "Swap the Plus-One" });
	await swapForm.getByLabel("Name").fill(second);
	await swapForm.getByLabel("Phone").fill("0803 000 0063");
	await swapForm.getByRole("button", { name: "Swap Plus-One" }).click();
	await expect(admin.getByRole("status")).toContainText("the old link no longer works");
	const secondLink = (await admin.getByRole("link", { name: `Open Ticket for ${second}` }).getAttribute("href"))!;
	expect(secondLink).not.toBe(firstLink);

	expect((await admin.request.get(firstLink)).status()).toBe(404);
	await admin.goto(secondLink);
	await expect(admin.getByText(second)).toBeVisible();

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Plus-One swapped").first()).toBeVisible();
	await expect(admin.getByText("Plus-One added").first()).toBeVisible();
	await expect(admin.getByText("Name changed").first()).toBeVisible();
});

test("when a Place changes hands, an Admin gives the Guest's Ticket the buyer's phone and email", async () => {
	const seller = `Seller ${tag()}`;
	const id = await sell(seller);
	await admin.goto(`/admin/guests/${id}`);
	await expect(admin.getByText(`Names, phones, emails and Plus-Ones can change until ${lagosTime(e2eDeadline() - 1)}.`)).toBeVisible();

	const form = admin.getByRole("form", { name: "Guest's phone and email" });
	await form.getByLabel("Phone").fill("12345");
	await form.getByRole("button", { name: "Change Guest's phone and email" }).click();
	await expect(admin.getByRole("alert")).toContainText("Enter the phone number");
	await expect(form.getByLabel("Phone")).toHaveAttribute("aria-invalid", "true");

	await form.getByLabel("Phone").fill("0803 000 0065");
	await form.getByLabel("Email").fill("Buyer@Example.test");
	await form.getByRole("button", { name: "Change Guest's phone and email" }).click();
	await expect(admin.getByRole("status")).toContainText("Guest's phone and email saved");
	const guest = admin.getByRole("region", { name: "Guest", exact: true });
	await expect(guest).toContainText("+2348030000065");
	await expect(guest).toContainText("buyer@example.test");
	await expect(form.getByLabel("Phone")).toHaveValue("+2348030000065");

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Phone or email changed").first()).toBeVisible();
});

test("when a Guest sells their Place on, an Admin swaps the Guest and the old Ticket link stops working", async () => {
	const seller = `Sold On ${tag()}`;
	const newGuest = `New Guest ${tag()}`;
	const id = await sell(seller);
	await admin.goto(`/admin/guests/${id}`);
	const oldLink = (await admin.getByRole("link", { name: `Open Ticket for ${seller}` }).getAttribute("href"))!;

	const form = admin.getByRole("form", { name: "Swap the Guest (sold their Place on)" });
	await expect(form).toContainText("the old Ticket link stops working");
	await form.getByLabel("Name").fill(newGuest);
	await form.getByLabel("Phone").fill("12345");
	await form.getByRole("button", { name: "Swap Guest" }).click();
	await expect(admin.getByRole("alert")).toContainText("Enter the phone number");
	await expect(form.getByLabel("Phone")).toHaveAttribute("aria-invalid", "true");
	await expect(form.getByLabel("Name")).toHaveValue(newGuest);

	await form.getByLabel("Phone").fill("0803 000 0066");
	await form.getByLabel("Email").fill("New.Guest@Example.test");
	await form.getByRole("button", { name: "Swap Guest" }).click();
	await expect(admin.getByRole("status")).toContainText("Guest swapped");
	await expect(admin.getByRole("heading", { level: 1 })).toHaveText(newGuest);
	const guest = admin.getByRole("region", { name: "Guest", exact: true });
	await expect(guest).toContainText("+2348030000066");
	await expect(guest).toContainText("new.guest@example.test");
	const newLink = (await admin.getByRole("link", { name: `Open Ticket for ${newGuest}` }).getAttribute("href"))!;
	expect(newLink).not.toBe(oldLink);

	expect((await admin.request.get(oldLink)).status()).toBe(404);
	await admin.goto(newLink);
	await expect(admin.getByText(newGuest)).toBeVisible();

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Guest swapped").first()).toBeVisible();
});

test("an Admin cancels a Registration for a refund: the Ticket stops working and the seller still owes it", async () => {
	const name = `Refunded ${tag()}`;
	const id = await sell(name, "0803 000 0067");
	await admin.goto(`/admin/guests/${id}`);
	const link = (await admin.getByRole("link", { name: `Open Ticket for ${name}` }).getAttribute("href"))!;

	const cancel = admin.getByRole("region", { name: "Cancel for a refund" });
	await expect(cancel).toContainText("the sale stays in what the Rep owes");
	await expect(cancel).toContainText("The Ticket stops working and the Place goes back on sale.");
	await cancel.getByLabel("Note").fill("Asked on WhatsApp, 3 Nov");
	await cancel.getByLabel(/The Ticket stops working/).check();
	await cancel.getByRole("button", { name: "Cancel this Registration" }).click();

	await expect(admin.getByRole("status")).toHaveCount(1);
	await expect(admin.getByTestId("cancelled")).toContainText("Cancelled for a refund");
	await expect(admin.getByTestId("cancelled")).toContainText("Asked on WhatsApp, 3 Nov");
	await expect(admin.getByTestId("cancelled")).toContainText("The Ticket no longer works, and the Place is back on sale.");
	await expect(admin.getByRole("button", { name: "Change Guest's name" })).toHaveCount(0);
	await expect(admin.getByRole("link", { name: /Open Ticket/ })).toHaveCount(0);
	await expect(admin.getByRole("region", { name: "Cancel for a refund" })).toHaveCount(0);

	const ticket = await admin.request.get(link);
	expect(ticket.status()).toBe(410);
	expect(await ticket.text()).toContain("This ticket was cancelled");

	await admin.goto(`/rep/sales/${id}`);
	await expect(admin.getByTestId("sale-cancelled")).toContainText("What the Rep collected stays in what they owe");
	await expect(admin.getByRole("link", { name: /Send on WhatsApp/ })).toHaveCount(0);
	await admin.goto("/rep/sales");
	await expect(admin.getByRole("listitem").filter({ hasText: name })).toContainText("Cancelled for a refund");

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Registration cancelled for a refund").first()).toBeVisible();
});

test("once the Change Deadline has passed the server refuses a change sent from an open form", async () => {
	const guest = `Too Late ${tag()}`;
	const id = await sell(guest);
	await admin.goto(`/admin/guests/${id}`);

	// Another tab moves the Change Deadline into the past while this form is open.
	const other = await admin.context().newPage();
	await blockBeacon(other);
	try {
		await setLastChangeDay(other, yesterdayInLagos());

		await admin.getByLabel("Guest's name").fill("Should Not Stick");
		await admin.getByRole("button", { name: "Change Guest's name" }).click();

		await expect(admin.getByRole("alert")).toContainText("The Change Deadline passed");
		await expect(admin.getByRole("heading", { level: 1 })).toHaveText(guest);
		await expect(admin.getByRole("button", { name: "Change Guest's name" })).toHaveCount(0);
		await expect(admin.getByRole("button", { name: "Swap Guest" })).toHaveCount(0);
	} finally {
		await setLastChangeDay(other, e2eLastChangeDay());
		await other.close();
	}
});

test("the guest list exports as CSV that opens as text, never as a formula", async ({ browser }) => {
	const name = `=SUM(1,1) Export ${tag()}`;
	await sell(name, "0803 000 0064");

	await admin.goto("/admin/guests");
	const [download] = await Promise.all([
		admin.waitForEvent("download"),
		admin.getByRole("link", { name: "Export the guest list (CSV)" }).click(),
	]);
	expect(download.suggestedFilename()).toMatch(/^fit-africa-fest-guests-\d{4}-\d{2}-\d{2}\.csv$/);

	const response = await admin.request.get("/admin/guests.csv");
	expect(response.headers()["content-type"]).toBe("text/csv; charset=utf-8");
	expect(response.headers()["cache-control"]).toBe("private, no-store");
	const csv = await response.text();
	expect(csv).toContain(`"'${name}","Guest","'${name}","","0803 000 0064"`);

	// Signed out, the export is not there to take.
	const stranger = await browser.newContext({ baseURL: test.info().project.use.baseURL });
	const signedOut = await stranger.request.get("/admin/guests.csv", { maxRedirects: 0 });
	expect(signedOut.status()).toBe(303);
	expect(signedOut.headers()["location"]).toBe("/signin");
	await stranger.close();
});

// Accommodation (#10). The room settings and the Room Block are shared by every
// spec, so these run here, in order, with this file's one signed-in Admin
// (no extra sign-in link), and the afterAll puts rooms back to "not offered".
// Online payment goes through the local fake Paystack.
const onlineRoomGuest = `Room Online ${tag()}`;

test("an Admin sets the room price, Room Block and Room Cut-off, and Stay shows the offer", async ({ page }) => {
	await blockBeacon(page);
	await saveRooms("50,000", "2", e2eLastChangeDay());

	await expect(admin.getByLabel("Room price (naira)")).toHaveValue("50000");
	await expect(admin.getByLabel("Room Block")).toHaveValue("2");
	await expect(admin.getByLabel("Room Cut-off")).toHaveValue(e2eLastChangeDay());
	await page.goto("/stay");
	await expect(page.getByText("₦50,000 for the Deluxe Suite, on top of your Ticket.")).toBeVisible();
	await expect(page.getByText(`Add or change a Deluxe Suite until ${lagosLongDate(e2eDeadline() - 1)}.`)).toBeVisible();
});

test("a Guest adds a room online, pays the Ticket and room price together, and sees it on the confirmation and Ticket", async ({ browser }, testInfo) => {
	const page = await guestPage(browser, testInfo);
	await page.goto("/register?for=rave");
	await expect(page.getByRole("heading", { name: "A Deluxe Suite" })).toBeVisible();
	await page.getByLabel("Full name", { exact: true }).fill(onlineRoomGuest);
	await page.getByLabel("Phone", { exact: true }).fill("0803 000 0950");
	await page.getByLabel("Email", { exact: true }).fill("e2e-room-guest@example.test");
	await expect(page.locator("[data-total]")).toHaveText("₦50,929", { useInnerText: true });
	await page.getByText("Stay at Welcome Centre").click();
	await expect(page.locator("[data-total]")).toHaveText("₦101,749", { useInnerText: true });
	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });

	await page.getByRole("button", { name: "Pay ₦101,749" }).click();
	await expect(page.locator("[data-amount]")).toHaveText("10174900");
	await page.getByRole("button", { name: "Pay", exact: true }).click();

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in");
	await expect(page.getByTestId("accommodation")).toContainText("your Deluxe Suite at Welcome Centre is booked");
	await page.getByRole("link", { name: `Open ticket for ${onlineRoomGuest}` }).click();
	await expect(page.getByTestId("accommodation")).toContainText("A Deluxe Suite at Welcome Centre");
	await page.context().close();
});

test("an Assisted Sale with a room takes the last one, and both forms then say Rooms Sold Out", async ({ browser }, testInfo) => {
	await admin.goto("/rep");
	await admin.getByLabel("Guest's name").fill(`Room Assisted ${tag()}`);
	await admin.getByLabel("Phone", { exact: true }).fill("0803 000 0951");
	await admin.getByLabel("Cash").check();
	await expect(admin.getByText("collect ₦100,000 in all. 1 room left.")).toBeVisible();
	await admin.getByLabel("Add a room").check();
	await admin.getByRole("button", { name: "Record sale" }).click();
	await expect(admin).toHaveURL(/\/rep\/sales\/[0-9a-f-]{36}\?recorded=1$/);
	await expect(admin.getByText("You now owe ₦100,000")).toBeVisible();
	await expect(admin.getByText("A room, night of Saturday 5 December")).toBeVisible();

	await admin.goto("/rep");
	await expect(admin.getByTestId("rooms-sold-out")).toHaveText(/Rooms Sold Out/);
	await expect(admin.getByLabel("Add a room")).toHaveCount(0);
	const page = await guestPage(browser, testInfo);
	await page.goto("/register?for=rave");
	await expect(page.locator('[data-rooms="sold-out"]')).toContainText("Deluxe Suites sold out.");
	await expect(page.getByText("Stay at Welcome Centre")).toHaveCount(0);
	await page.context().close();
});

test("an Admin removes a room and the Room Block has it again, then adds it back", async () => {
	await admin.goto("/admin/guests");
	await admin.getByLabel("Find someone").fill(onlineRoomGuest);
	await admin.getByRole("button", { name: "Search" }).click();
	await admin.getByRole("link", { name: onlineRoomGuest }).first().click();
	await expect(admin.getByText("A room at Welcome Centre for the night of Saturday 5 December.")).toBeVisible();

	await admin.getByRole("button", { name: "Remove the room" }).click();
	await expect(admin.getByRole("status")).toContainText("Room removed");
	await expect(admin.getByText("No room.", { exact: true })).toBeVisible();
	await admin.goto("/rep");
	await expect(admin.getByText("1 room left.")).toBeVisible();

	await admin.goBack();
	await admin.getByRole("button", { name: "Add a room" }).click();
	await expect(admin.getByRole("status")).toContainText("Room added");
	await admin.goto("/admin/audit");
	await expect(admin.getByText("Room removed", { exact: true }).first()).toBeVisible();
	await expect(admin.getByText("Room added", { exact: true }).first()).toBeVisible();
});

test("an Admin exports the room list for the hotel, and nobody signed out can", async ({ browser }, testInfo) => {
	const response = await admin.request.get("/admin/rooms.csv");
	expect(response.status()).toBe(200);
	expect(response.headers()["content-disposition"]).toMatch(/attachment; filename="fit-africa-fest-rooms-\d{4}-\d{2}-\d{2}\.csv"/);
	const csv = await response.text();
	expect(csv.split("\r\n")[0]).toBe('﻿"Guest","Guest phone","Plus-One","Night of","Nights"');
	expect(csv).toContain(`"${onlineRoomGuest}","0803 000 0950","","Saturday 5 December 2026","1"`);

	const page = await guestPage(browser, testInfo);
	const signedOut = await page.request.get("/admin/rooms.csv", { maxRedirects: 0 });
	expect(signedOut.status()).toBe(303);
	await page.context().close();
});

// Adding a room later (#11), by Paystack link and as an Assisted Sale, with
// the same Admin, who sells these Tickets and so is their Rep.
const ROOMS_PAID = 5;

/** The room link the sale page shows, after "Make a Paystack link". */
async function makeRoomLink(): Promise<string> {
	await admin.getByRole("button", { name: "Make a Paystack link" }).click();
	await expect(admin.getByRole("status")).toContainText("Room link made");
	const url = (await admin.getByTestId("room-link").locator(".url").textContent())!.trim();
	expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/checkout\/ffa-/);
	const whatsapp = (await admin.getByRole("link", { name: "Send room link on WhatsApp" }).getAttribute("href"))!;
	expect(whatsapp).toMatch(/^https:\/\/wa\.me\/234803000095\d\?text=/);
	expect(whatsapp.endsWith(encodeURIComponent(url))).toBe(true);
	return url;
}

test("an Admin sends a Guest a Paystack link for a room added later, and the room is theirs once paid", async ({ browser }, testInfo) => {
	await saveRooms("50,000", String(ROOMS_PAID - 1), e2eLastChangeDay());
	const guest = `Room Later ${tag()}`;
	await sell(guest, "0803 000 0952");
	await expect(admin.getByRole("heading", { name: "Sell a room" })).toBeVisible();
	await expect(admin.getByText("is ₦50,000. 2 rooms left.")).toBeVisible();
	const link = await makeRoomLink();

	const page = await guestPage(browser, testInfo);
	await page.goto(link);
	await expect(page.locator("[data-amount]")).toHaveText("5092900");
	await page.getByRole("button", { name: "Pay", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Deluxe Suite booked");
	await expect(page.getByTestId("accommodation")).toContainText("Your Deluxe Suite at Welcome Centre is booked");
	await page.getByRole("link", { name: `Open ticket for ${guest}` }).click();
	await expect(page.getByTestId("accommodation")).toContainText("A Deluxe Suite at Welcome Centre");
	await page.context().close();

	await admin.reload();
	await expect(admin.getByText("A room, night of Saturday 5 December")).toBeVisible();
	// Not straight from Record sale, so the plain facts rather than what is owed.
	await expect(admin.getByTestId("sale-summary")).toContainText("Sold for ₦50,000 in cash");
	await expect(admin.getByRole("heading", { name: "Sell a room" })).toHaveCount(0);
	const csv = await (await admin.request.get("/admin/rooms.csv")).text();
	expect(csv).toContain(`"${guest}","0803 000 0952","","Saturday 5 December 2026","1"`);
});

test("a Rep records a room added later as paid to them in cash, and owes its price", async () => {
	const guest = `Room Cash ${tag()}`;
	await sell(guest, "0803 000 0953");
	await admin.getByLabel("Cash").check();
	await admin.getByLabel("Room payment note").fill("Paid at the gym");
	await admin.getByRole("button", { name: "Record room paid to me" }).click();

	await expect(admin.getByRole("status")).toContainText("Room recorded");
	await expect(admin.getByTestId("sale-summary")).toContainText("Sold for ₦100,000 in cash");
	await expect(admin.getByText("A room, night of Saturday 5 December")).toBeVisible();
	await admin.goto("/admin/audit");
	await expect(admin.getByText("Room sold later by a Rep", { exact: true }).first()).toBeVisible();
	await expect(admin.getByText("Room paid online and added", { exact: true }).first()).toBeVisible();
});

test("a room paid by link after the last room has gone goes on the refund list", async ({ browser }, testInfo) => {
	await saveRooms("50,000", String(ROOMS_PAID), e2eLastChangeDay());
	const late = `Room Late ${tag()}`;
	await sell(late, "0803 000 0954");
	const link = await makeRoomLink();
	// The last room goes to another Guest, paid to the Rep, before this one pays.
	await sell(`Room Last ${tag()}`, "0803 000 0955");
	await admin.getByLabel("Transfer").check();
	await admin.getByRole("button", { name: "Record room paid to me" }).click();
	await expect(admin.getByRole("status")).toContainText("Room recorded");

	const page = await guestPage(browser, testInfo);
	await page.goto(link);
	await page.getByRole("button", { name: "Pay, webhook lost" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payment received");
	await expect(page.getByRole("status")).toContainText("we could not add a suite");
	await page.context().close();

	await admin.goto("/admin/refunds");
	const due = admin.getByRole("list", { name: "To refund" }).getByRole("listitem").filter({ hasText: late });
	await expect(due).toContainText("Paid for a room added later, but the room had gone or rooms had closed");
	// Refunded by hand, so the takings spec, which runs after, still counts only its own refund.
	await due.getByLabel("Note").fill("Room refunded from the Paystack dashboard");
	await due.getByRole("button", { name: "Mark refunded" }).click();
	await expect(admin.getByRole("list", { name: "To refund" }).getByText(late)).toHaveCount(0);
});

test("after the Room Cut-off rooms are closed on the forms", async ({ browser }, testInfo) => {
	await saveRooms("50,000", String(ROOMS_PAID), yesterdayInLagos());

	const page = await guestPage(browser, testInfo);
	await page.goto("/register?for=rave");
	await expect(page.locator('[data-rooms="closed"]')).toContainText("The last day to book a Deluxe Suite was");
	await page.context().close();
	await admin.goto("/rep");
	await expect(admin.getByText("Rooms are closed: the Room Cut-off has passed.")).toBeVisible();
});
