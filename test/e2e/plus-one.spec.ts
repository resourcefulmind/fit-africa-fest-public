import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { BOOTSTRAP_ADMINS, logMark, signInLinkFor } from "./server-log";

const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

// Sign-in links are capped at 30 per UTC day in all, so this file signs in
// one bootstrap Admin per project (slot 8, +10 on desktop) and records its
// sales through /rep as that Admin: two links per run.
test.describe.configure({ mode: "serial" });

async function newPage(browser: Browser, testInfo: TestInfo): Promise<Page> {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	const page = await context.newPage();
	await page.route(BEACON_SRC, (route) => route.fulfill({ status: 204 }));
	return page;
}

let seller: Page;

test.beforeAll(async ({ browser }, testInfo) => {
	seller = await newPage(browser, testInfo);
	const email = BOOTSTRAP_ADMINS[8 + (testInfo.project.name === "phone" ? 0 : 10)];
	const mark = await logMark();
	await seller.goto("/signin");
	await seller.getByLabel("Email").fill(email);
	await seller.getByRole("button", { name: "Email me a link" }).click();
	await expect(seller.getByRole("status")).toContainText("If that address is on the staff list");
	const link = new URL(await signInLinkFor(email, mark));
	await seller.goto(link.pathname + link.search);
	await seller.getByRole("button", { name: "Sign in" }).click();
	await expect(seller).toHaveURL("/admin");
});

test.afterAll(async () => {
	await seller?.context().close();
});

const tag = () => Math.random().toString(36).slice(2, 6);

/** Records a sale with a Plus-One and returns both Ticket links from the confirmation. */
async function sellWithPlusOne(guest: string, plusOne: string): Promise<{ guestLink: string; plusOneLink: string }> {
	await seller.goto("/rep");
	await seller.getByLabel("Guest's name").fill(guest);
	await seller.getByLabel("Phone", { exact: true }).fill("0803 000 0031");
	await seller.getByLabel("Cash").check();
	await seller.getByLabel("Add a Plus-One").check();
	await seller.getByLabel("Plus-One's name").fill(plusOne);
	await seller.getByLabel("Plus-One's phone").fill("0803 000 0032");
	await seller.getByRole("button", { name: "Record sale" }).click();
	await expect(seller).toHaveURL(/\/rep\/sales\/[0-9a-f-]{36}\?recorded=1$/);

	const guestTicket = seller.getByRole("region", { name: `Guest: ${guest}` });
	const plusOneTicket = seller.getByRole("region", { name: `Plus-One: ${plusOne}` });
	return {
		guestLink: (await guestTicket.getByRole("link", { name: "Open Ticket" }).getAttribute("href"))!,
		plusOneLink: (await plusOneTicket.getByRole("link", { name: "Open Ticket" }).getAttribute("href"))!,
	};
}

test("a sale with a Plus-One shows both Tickets, each with its own WhatsApp button", async () => {
	const guest = `Ada Test ${tag()}`;
	const plusOne = `Chidi Test ${tag()}`;

	await seller.goto("/rep");
	await expect(seller.getByLabel("Plus-One's name")).toBeHidden();
	const { guestLink, plusOneLink } = await sellWithPlusOne(guest, plusOne);

	await expect(seller.getByRole("heading", { level: 1 })).toHaveText(guest);
	expect(guestLink).toMatch(/\/t\/[A-Z2-7]{26}$/);
	expect(plusOneLink).toMatch(/\/t\/[A-Z2-7]{26}$/);
	expect(plusOneLink).not.toBe(guestLink);

	const guestWhatsapp = await seller
		.getByRole("region", { name: `Guest: ${guest}` })
		.getByRole("link", { name: "Send on WhatsApp" })
		.getAttribute("href");
	expect(guestWhatsapp).toMatch(/^https:\/\/wa\.me\/2348030000031\?text=/);
	expect(new URL(guestWhatsapp!).searchParams.get("text")).toContain(guestLink);
	const plusOneWhatsapp = await seller
		.getByRole("region", { name: `Plus-One: ${plusOne}` })
		.getByRole("link", { name: "Send on WhatsApp" })
		.getAttribute("href");
	expect(plusOneWhatsapp).toMatch(/^https:\/\/wa\.me\/2348030000032\?text=/);
	expect(new URL(plusOneWhatsapp!).searchParams.get("text")).toContain(plusOneLink);
});

test("the Plus-One's Ticket is blue, says PLUS-ONE and lets them join the Mailing List themselves", async ({ browser }, testInfo) => {
	const plusOne = `Bisi Test ${tag()}`;
	const { guestLink, plusOneLink } = await sellWithPlusOne(`Tunde Test ${tag()}`, plusOne);

	const holder = await newPage(browser, testInfo);
	await holder.goto(new URL(plusOneLink).pathname);
	const ticket = holder.getByRole("article");
	await expect(ticket.getByText("Plus-One", { exact: true })).toHaveJSProperty("innerText", "PLUS-ONE");
	await expect(ticket).toHaveCSS("background-color", "rgb(31, 44, 255)");
	await expect(ticket).toHaveCSS("color", "rgb(255, 255, 255)");
	await expect(ticket).toContainText("Blue wristband");
	await expect(holder.getByText(plusOne)).toBeVisible();
	expect(await holder.content()).not.toContain("0032");

	await holder.getByRole("button", { name: "Join the Mailing List" }).click();
	await expect(holder).toHaveURL(new URL(plusOneLink).pathname);
	await expect(holder.getByRole("status")).toContainText("You are on the Mailing List");
	await holder.reload();
	await expect(holder.getByRole("button", { name: "Leave the Mailing List" })).toBeVisible();
	await holder.getByRole("button", { name: "Leave the Mailing List" }).click();
	await expect(holder.getByRole("status")).toContainText("You are not on the Mailing List");
	await expect(holder.getByRole("button", { name: "Join the Mailing List" })).toBeVisible();

	// The Guest answered at Registration, so their Ticket offers no choice.
	await holder.goto(new URL(guestLink).pathname);
	await expect(holder.getByText("Guest", { exact: true })).toBeVisible();
	await expect(holder.getByRole("article")).toContainText("Neon wristband");
	await expect(holder.getByRole("button", { name: /Mailing List/ })).toHaveCount(0);
	await holder.context().close();
});

test("another site cannot sign a Plus-One up to the Mailing List", async ({ browser, request }, testInfo) => {
	const { plusOneLink } = await sellWithPlusOne(`Seyi Test ${tag()}`, `Wale Test ${tag()}`);
	const path = new URL(plusOneLink).pathname;

	const response = await request.post(path, {
		form: { mailingList: "join" },
		headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
		maxRedirects: 0,
	});
	expect(response.status()).toBe(403);

	const holder = await newPage(browser, testInfo);
	await holder.goto(path);
	await expect(holder.getByRole("button", { name: "Join the Mailing List" })).toBeVisible();

	// The same post from the page's own origin goes through, so the refusal above was the origin check.
	const sameSite = await request.post(path, {
		form: { mailingList: "join" },
		headers: { Origin: new URL(plusOneLink).origin, "Sec-Fetch-Site": "same-origin" },
		maxRedirects: 0,
	});
	expect(sameSite.status()).toBe(303);
	await holder.reload();
	await expect(holder.getByRole("button", { name: "Leave the Mailing List" })).toBeVisible();
	await holder.context().close();
});

test("a Rep sees why a Plus-One was refused, with the Plus-One still ticked", async () => {
	await seller.goto("/rep");
	await seller.getByLabel("Guest's name").fill("Kept Guest");
	await seller.getByLabel("Phone", { exact: true }).fill("0803 000 0033");
	await seller.getByLabel("Cash").check();
	await seller.getByLabel("Add a Plus-One").check();
	await seller.getByLabel("Plus-One's phone").fill("12345");
	await seller.getByRole("button", { name: "Record sale" }).click();

	await expect(seller).toHaveURL("/rep");
	await expect(seller.getByRole("alert")).toContainText("Enter the Plus-One's name");
	await expect(seller.getByRole("alert")).toContainText("Check the Plus-One's phone number");
	await expect(seller.getByLabel("Add a Plus-One")).toBeChecked();
	await expect(seller.getByLabel("Plus-One's phone")).toHaveValue("12345");
	await expect(seller.getByLabel("Plus-One's phone")).toHaveAttribute("aria-invalid", "true");
});
