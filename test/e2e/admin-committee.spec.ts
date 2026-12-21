import { expect, test } from "@playwright/test";
import { newPhone, signInAsDoorStaff } from "./door-seed";
import { blockBeacon } from "./staff-session";

// Committee Guests (docs/specs/committee-guests.md): an Admin issues a committee
// member's free guest Tickets. Runs with the Door specs (playwright.config.ts),
// which sign staff in straight through the local D1.

const tag = () => Math.random().toString(36).slice(2, 6).replace(/\d/g, "x");

test("an Admin issues a committee member's guest Tickets, sends them all in one WhatsApp, and finds them on People", async ({ browser }, testInfo) => {
	const member = `Ada ${tag()}`;
	const phone = newPhone();
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	await signInAsDoorStaff(context, String(testInfo.project.use.baseURL), "Committee Admin", "admin");
	const page = await context.newPage();
	await blockBeacon(page);

	await page.goto("/admin/committee");
	await expect(page.getByRole("heading", { name: "Committee Guests", level: 1 })).toBeVisible();
	await page.getByLabel("Committee member's name").fill(member);
	await page.getByLabel("Their phone").fill(`0${phone.slice(3)}`);
	await page.getByLabel("How many guests").fill("2");
	await page.getByRole("button", { name: "Issue guest Tickets" }).click();

	await expect(page.getByRole("status")).toContainText(`2 guest Tickets issued for ${member}.`);
	const row = page.getByRole("list", { name: "Committee members" }).getByRole("listitem").filter({ hasText: member }).first();
	await expect(row.getByRole("link", { name: `${member}'s Guest 1` })).toBeVisible();
	await expect(row.getByRole("link", { name: `${member}'s Guest 2` })).toBeVisible();
	const whatsapp = row.getByRole("link", { name: `Send ${member} all 2 tickets on WhatsApp` });
	const href = (await whatsapp.getAttribute("href"))!;
	expect(href.startsWith(`https://wa.me/${phone}?text=`)).toBe(true);
	expect(decodeURIComponent(href.split("?text=")[1])).toMatch(/\n1\. http\S+\/t\/[A-Z2-7]{26}\n2\. http\S+\/t\/[A-Z2-7]{26}$/);

	await page.goto(`/admin/people?q=${encodeURIComponent(`${member}'s Guest`)}`);
	await expect(page.getByRole("list", { name: "People" }).getByRole("listitem").first()).toContainText(`Committee Guest of ${member}`);
	await context.close();
});

test("a Rep cannot open the Committee Guests page", async ({ browser }, testInfo) => {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	await signInAsDoorStaff(context, String(testInfo.project.use.baseURL), "Committee Rep", "rep");
	const page = await context.newPage();
	await blockBeacon(page);

	const response = await page.goto("/admin/committee");

	expect(response?.status()).toBe(403);
	await context.close();
});
