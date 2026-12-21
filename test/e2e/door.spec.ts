import { expect, test, type Page } from "@playwright/test";
import { localSql, newCode, signInAsDoorStaff, sweatPassSql, ticketsSql } from "./door-seed";

// The Door (#18; spec: Design > Door, ADR 0002): the list comes down with
// signal, then Check-ins work in airplane mode, once to The Sweat and once to
// The Rave. The phone's clock is set to 5 December, except when signing out.

const lagos = (time: string) => new Date(`2026-12-05T${time}:00+01:00`);

// No beacon route here: staff pages carry no analytics beacon, and a
// Playwright route stops the service worker answering the page's requests.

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

test("Door Staff check people in with no signal, once to The Sweat and once to The Rave", async ({ page, context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	const guest = { name: "Ada Door", code: newCode() };
	const plusOne = { name: "Tunde Door", code: newCode() };
	const cancelled = { name: "Chidi Cancelled", code: newCode() };
	const child = newCode();
	const adult = newCode();
	localSql(
		ticketsSql(guest, plusOne) +
			ticketsSql(cancelled, undefined, { cancelled: true }) +
			sweatPassSql("Tolu Door", child, { minor: true }) +
			sweatPassSql("Bisi Door", adult),
	);

	await page.clock.setFixedTime(lagos("06:30"));
	await page.goto("/door");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Morning Workout");
	await expect(page.getByRole("status")).toContainText(/Door list: [\d,]+ people, updated at /);
	// The page says when it and its files are on the phone, before the signal goes.
	await expect(page.getByRole("status")).toContainText("Ready for no signal.");
	// This phone's clock is set to 5 December, so the Door asks for it to be put right.
	await expect(page.getByText(/^This phone's clock is \d+ (minutes|hours|days) (ahead|behind),/)).toBeVisible();

	await context.setOffline(true);
	await page.reload();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Morning Workout");
	await expect(page.getByRole("status")).toContainText("No signal: working from this phone.");

	// The Sweat: everyone gets the workout band, a child's pass says Under 18.
	let result = await check(page, guest.code.slice(0, 8));
	await expect(result).toHaveAttribute("data-tone", "workout");
	await expect(result).toContainText("Guest");
	await expect(result).toContainText("Ada Door");
	await expect(result).toContainText("Workout wristband");
	await next(page);

	result = await check(page, guest.code);
	await expect(result).toHaveAttribute("data-tone", "stop");
	await expect(result).toContainText("Already checked in");
	await expect(result).toContainText("Checked in to Morning Workout at 6:30am.");
	await next(page);

	result = await check(page, child);
	await expect(result).toHaveAttribute("data-tone", "workout");
	await expect(result).toContainText("Free Workout Pass");
	await expect(result).toContainText("Under 18");
	await next(page);

	result = await check(page, cancelled.code);
	await expect(result).toHaveAttribute("data-tone", "stop");
	await expect(result).toContainText("Cancelled");
	await next(page);

	result = await check(page, "ZZZZ ZZZZ");
	await expect(result).toContainText("Not on this phone's list");
	await next(page);
	await expect(page.getByText("2 checked in to Morning Workout on this phone.")).toBeAttached();
	await expect(page.locator("[data-here]")).toHaveText("2");

	// The Rave, still with no signal: a new Check-in, in the person's own band.
	await page.clock.setFixedTime(lagos("21:05"));
	result = await check(page, guest.code);
	await expect(result).toHaveAttribute("data-tone", "guest");
	await expect(result).toContainText("Neon wristband");
	await next(page);

	result = await check(page, plusOne.code);
	await expect(result).toHaveAttribute("data-tone", "plus_one");
	await expect(result).toContainText("Plus-One");
	await expect(result).toContainText("Blue wristband");
	await next(page);

	result = await check(page, adult);
	await expect(result).toHaveAttribute("data-tone", "stop");
	await expect(result).toContainText("Free Workout Pass: morning only");
	await next(page);

	// Check-ins outlive the page being closed.
	await page.reload();
	result = await check(page, guest.code);
	await expect(result).toContainText("Checked in to The Rave at 9:05pm.");
});

test("a walk-in who signed up after the list came down is found while there is signal", async ({ page, context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	await page.clock.setFixedTime(lagos("07:10"));
	await page.goto("/door");
	await expect(page.getByRole("status")).toContainText("Door list:");

	const walkIn = newCode();
	localSql(sweatPassSql("Kemi Walk-in", walkIn));
	const result = await check(page, `https://fitafricafest.com/t/${walkIn}`);
	await expect(result).toHaveAttribute("data-tone", "workout");
	await expect(result).toContainText("Kemi Walk-in");
});

test("signing out takes the Door list off the phone", async ({ page, context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	await page.goto("/door");
	await expect(page.getByRole("status")).toContainText("Door list:");
	// On the real time, the clock warning stays away.
	await expect(page.getByText(/^This phone's clock is/)).toBeHidden();
	expect(await page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "faf-door"))).toBe(true);

	await page.getByRole("button", { name: "Sign out" }).click();
	await expect(page).toHaveURL(/\/signin/);
	expect(await page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "faf-door"))).toBe(false);
});

test("the Door list carries no full phone number and no email", async ({ context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	const phone = "2348039998877";
	localSql(ticketsSql({ name: "Ada Private", code: newCode(), phone }));
	const response = await context.request.get("/api/door/guests");
	expect(response.status()).toBe(200);
	const body = await response.text();
	expect(body).toContain('"last4":"8877"');
	expect(body).not.toContain(phone);
	expect(body).not.toContain("@example.test");
});
