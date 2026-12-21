import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { localSql, newCode, signInAsDoorStaff, ticketsSql } from "./door-seed";

// Door search and sync (#19; spec: Design > Door): Door Staff find people by
// name or the last 4 digits of their phone; with signal each Check-in is
// claimed from the server first, so a second phone refuses it; with none, it
// syncs later, the earliest counts and the other is a conflict for Admins.
// Every phone's clock is set to the morning of 5 December.

const lagos = (time: string) => new Date(`2026-12-05T${time}:00+01:00`);

/** A Door phone signed in as `name`, its clock at `time`, with the list on it and ready for no signal. */
async function doorPhone(browser: Browser, baseURL: string, name: string, time: string): Promise<Page> {
	const context = await browser.newContext({ ...devices["Pixel 7"], baseURL });
	await signInAsDoorStaff(context, baseURL, name);
	const page = await context.newPage();
	await page.clock.setFixedTime(lagos(time));
	await page.goto("/door");
	await expect(page.getByRole("status")).toContainText("Ready for no signal.");
	return page;
}

/** Types a code as Door Staff would and returns the result screen. */
async function check(page: Page, code: string) {
	await page.getByLabel("Or type the code under the QR").fill(code);
	await page.getByRole("button", { name: "Check", exact: true }).click();
	const result = page.getByRole("alertdialog");
	await expect(result).toBeVisible();
	return result;
}

async function next(page: Page) {
	await page.getByRole("button", { name: "Next" }).click();
	await expect(page.getByRole("alertdialog")).toBeHidden();
}

test("Door Staff find a Guest by name or the last 4 digits of their phone, and check them in from the list", async ({ page, context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	const guest = { name: "Ngozi Searchwell", code: newCode(), phone: "2348030004321" };
	localSql(ticketsSql(guest, { name: "Emeka Searchwell", code: newCode() }));

	await page.clock.setFixedTime(lagos("06:30"));
	await page.goto("/door");
	await expect(page.getByRole("status")).toContainText("Door list:");
	const find = page.getByLabel("Or find them by name, or the last 4 digits of their phone");

	await find.fill("ngozi search");
	const ngozi = page.getByRole("button", { name: /Ngozi Searchwell/ });
	await expect(ngozi).toContainText("Guest · phone ending 4321");
	await ngozi.click();
	const result = page.getByRole("alertdialog");
	await expect(result).toContainText("Ngozi Searchwell");
	await expect(result).toContainText("Workout wristband");
	await next(page);

	await find.fill("4321");
	await expect(page.getByRole("button", { name: /Ngozi Searchwell/ })).toContainText("Checked in at 6:30am");
	await find.fill("searchwell");
	await expect(page.getByRole("button", { name: /Emeka Searchwell/ })).toContainText("Plus-One");

	await find.fill("zzqx");
	await expect(page.getByText("No one on this phone's list matches.")).toBeVisible();
});

test("with signal, a second phone refuses a Ticket the first already checked in", async ({ browser, baseURL }) => {
	const guest = { name: "Ada Twophones", code: newCode() };
	localSql(ticketsSql(guest));
	const gateA = await doorPhone(browser, baseURL!, "Bola Gate", "06:30");
	const gateB = await doorPhone(browser, baseURL!, "Tunde Gate", "06:40");

	await expect(await check(gateA, guest.code)).toContainText("Workout wristband");
	// Gate B's list came down before that, so only the server knows.
	const refused = await check(gateB, guest.code);
	await expect(refused).toContainText("Already checked in");
	await expect(refused).toContainText("Checked in to Morning Workout at 6:30am.");
});

test("offline gate drill: two phones, ten Tickets and a forwarded screenshot, synced afterwards with one conflict", async ({ browser, baseURL }) => {
	const guests = Array.from({ length: 10 }, (_, i) => ({ name: `Drill Guest ${String(i + 1).padStart(2, "0")}`, code: newCode() }));
	localSql(guests.map((g) => ticketsSql(g)).join("\n"));
	const gateA = await doorPhone(browser, baseURL!, "Bola Drill", "06:30");
	const gateB = await doorPhone(browser, baseURL!, "Tunde Drill", "06:45");
	await gateA.context().setOffline(true);
	await gateB.context().setOffline(true);

	for (const g of guests.slice(0, 5)) {
		await expect(await check(gateA, g.code)).toContainText("Workout wristband");
		await next(gateA);
	}
	for (const g of guests.slice(5)) {
		await expect(await check(gateB, g.code)).toContainText("Workout wristband");
		await next(gateB);
	}
	// Drill Guest 01's QR, forwarded to a friend, at the other gate with no signal: it gets in.
	await expect(await check(gateB, guests[0].code)).toContainText("Workout wristband");
	await next(gateB);
	await expect(gateA.getByRole("status")).toContainText("5 Check-ins waiting to send.");
	await expect(gateB.getByRole("status")).toContainText("6 Check-ins waiting to send.");

	await gateA.context().setOffline(false);
	await gateB.context().setOffline(false);
	await expect(gateA.getByRole("status")).not.toContainText("waiting to send");
	await expect(gateB.getByRole("status")).not.toContainText("waiting to send");

	const admin = await browser.newContext({ ...devices["Desktop Chrome"], baseURL });
	await signInAsDoorStaff(admin, baseURL!, "Kemi Admin", "admin");
	const adminPage = await admin.newPage();
	await adminPage.goto("/admin/door");
	await expect(adminPage.getByRole("link", { name: "Open the Door app" })).toHaveAttribute("href", "/door");
	const conflicts = adminPage.getByRole("list", { name: "Conflicts" }).getByRole("listitem").filter({ hasText: "Drill Guest" });
	await expect(conflicts).toHaveCount(1);
	await expect(conflicts).toContainText("Drill Guest 01, Guest");
	await expect(conflicts).toContainText("Morning Workout");
	await expect(conflicts).toContainText("Counts: 5 Dec, 06:30, checked in by Bola Drill");
	await expect(conflicts).toContainText("Also: 5 Dec, 06:45, checked in by Tunde Drill");

	await adminPage.goto("/admin");
	await expect(adminPage.getByTestId("needs-action")).toContainText("Door conflict");
	await expect(adminPage.getByTestId("check-ins")).toContainText(/Morning Workout \d+/);
});

test("signing out waits until the phone has sent its Check-ins", async ({ page, context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	const guest = { name: "Femi Unsent", code: newCode() };
	localSql(ticketsSql(guest));
	await page.clock.setFixedTime(lagos("06:30"));
	await page.goto("/door");
	await expect(page.getByRole("status")).toContainText("Ready for no signal.");

	await context.setOffline(true);
	await check(page, guest.code);
	await next(page);
	await page.getByRole("button", { name: "Sign out" }).click();
	await expect(page.getByText("1 Check-in not sent yet. Get signal, then sign out.")).toBeVisible();
	await expect(page).toHaveURL(/\/door$/);

	await context.setOffline(false);
	await expect(page.getByRole("status")).not.toContainText("waiting to send");
	await page.getByRole("button", { name: "Sign out" }).click();
	await expect(page).toHaveURL(/\/signin/);
	expect(await page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "faf-door"))).toBe(false);
});

test("while the server is asked the phone shows Checking, and a second tap does not turn the Check-in red", async ({ browser, baseURL }) => {
	const guest = { name: "Sade Doubletap", code: newCode() };
	localSql(ticketsSql(guest));
	const gate = await doorPhone(browser, baseURL!, "Bola Slow", "06:30");
	// Mobile data at the gate: the server takes a second to answer.
	await gate.route("**/api/door/claim", async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await route.continue();
	});

	await gate.getByLabel("Or type the code under the QR").fill(guest.code);
	const checkButton = gate.getByRole("button", { name: "Check", exact: true });
	await checkButton.click();
	const result = gate.getByRole("alertdialog");
	await expect(result).toContainText("Wait for the result before you scan again.");
	await expect(result.getByRole("button", { name: "Next" })).toBeHidden();
	// The Checking screen covers the form, so the second tap goes to the form behind it.
	await gate.getByLabel("Or type the code under the QR").press("Enter");

	await expect(result).toContainText("Workout wristband");
	await expect(result).toContainText(guest.name);
	await expect(result).not.toContainText("Already checked in");
});
