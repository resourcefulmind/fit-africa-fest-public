import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { signInAsDoorStaff } from "./door-seed";
import { blockBeacon } from "./staff-session";

// A Squad recorded as an Assisted Sale (docs/specs/squads.md, slice 2). It
// switches Squads on, so it runs in the "squads" project, one file at a time,
// and switches them off again when it ends. Its Admin and Rep get sessions
// written to the local D1, so it spends none of the 30 daily sign-in links,
// which the phone and desktop projects use up.
test.describe.configure({ mode: "serial" });

let admin: Page;
let rep: Page;
const suffix = Math.random().toString(36).slice(2, 6);
const squadName = `Yaba Runners ${suffix}`;

async function newPage(browser: Browser, testInfo: TestInfo): Promise<Page> {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	const page = await context.newPage();
	await blockBeacon(page);
	return page;
}

async function switchSquads(page: Page, on: boolean): Promise<void> {
	await page.goto("/admin/settings#squads");
	await page.getByLabel("Squads are on sale (untick to take them off)").setChecked(on);
	await page.getByRole("button", { name: "Save Squads" }).click();
	await expect(page.locator("#squads-now")).toHaveText(on ? "Squads are on sale now." : "Squads are not on sale now.");
}

test.beforeAll(async ({ browser }, testInfo) => {
	const baseURL = String(testInfo.project.use.baseURL);
	admin = await newPage(browser, testInfo);
	await signInAsDoorStaff(admin.context(), baseURL, `Squad Admin ${suffix}`, "admin");
	rep = await newPage(browser, testInfo);
	await signInAsDoorStaff(rep.context(), baseURL, `Squad Rep ${suffix}`, "rep");
});

test.afterAll(async () => {
	if (admin) await switchSquads(admin, false);
	await rep?.context().close();
	await admin?.context().close();
});

async function fillSquad(page: Page, name: string, member3Name: string): Promise<void> {
	await page.getByLabel("Squad name").fill(name);
	const lead = page.getByRole("group", { name: "Squad Lead" });
	await lead.getByLabel("Name").fill("Ada Lead");
	await lead.getByLabel("Phone").fill("0803 700 0001");
	await lead.getByLabel("Email").fill("ada.lead@example.test");
	const names = ["Bisi Two", member3Name, "Dayo Four", "Efe Five"];
	for (const [i, n] of [2, 3, 4, 5].entries()) {
		const member = page.getByRole("group", { name: `Member ${n}` });
		await member.getByLabel("Name").fill(names[i]);
		// The same phone twice is allowed: member 3 shares the Lead's.
		await member.getByLabel("Phone").fill(n === 3 ? "0803 700 0001" : `0803 700 000${n}`);
	}
	await page.getByLabel("Transfer").check();
}

test("Squads are not offered to a Rep while they are switched off", async () => {
	await rep.goto("/rep");
	await expect(rep.getByRole("link", { name: "Record a Squad of 5" })).toHaveCount(0);
	await rep.goto("/rep/squad");
	await expect(rep.getByText("Squads are not on sale right now, so a Squad cannot be recorded.")).toBeVisible();
	await expect(rep.getByRole("button", { name: "Record Squad" })).toHaveCount(0);
});

test("switching Squads on or off in Admin Settings shows on the Programme at once, not a minute later", async () => {
	const offer = admin.locator("[data-squad-offer]");
	await admin.goto("/programme");
	await expect(offer).toHaveCount(0);

	await switchSquads(admin, true);
	await admin.goto("/programme");
	await expect(offer).toContainText("Buy your Squad tickets");

	await switchSquads(admin, false);
	await admin.goto("/programme");
	await expect(offer).toHaveCount(0);
});

test("a Rep records a Squad of 5, owes ₦200,000 and sends each member their own Ticket on WhatsApp", async () => {
	await switchSquads(admin, true);

	await rep.goto("/rep");
	await rep.getByRole("link", { name: "Record a Squad of 5" }).click();
	await expect(rep.getByRole("heading", { level: 1 })).toHaveText("Squad of 5");
	await expect(rep.getByText("Collect ₦200,000 for all five in cash or by transfer")).toBeVisible();
	await expect(rep.getByLabel("Promoter Code")).toHaveCount(0);

	// A missing member's name is named, and what was typed stays.
	await fillSquad(rep, squadName, "");
	await rep.getByRole("button", { name: "Record Squad" }).click();
	await expect(rep.getByRole("alert")).toContainText("Enter member 3's name, up to 100 characters.");
	await expect(rep.getByLabel("Squad name")).toHaveValue(squadName);

	await rep.getByRole("group", { name: "Member 3" }).getByLabel("Name").fill("Chidi Three");
	await rep.getByRole("button", { name: "Record Squad" }).click();

	await expect(rep).toHaveURL(/\/rep\/squads\/[0-9a-f-]{36}\?recorded=1$/);
	await expect(rep.getByRole("heading", { level: 1 })).toHaveText(squadName);
	await expect(rep.getByTestId("sale-summary")).toContainText("Sale recorded. You now owe ₦200,000 more until you hand it over.");
	const members = [
		["Ada Lead", "2348037000001"],
		["Bisi Two", "2348037000002"],
		["Chidi Three", "2348037000001"],
		["Dayo Four", "2348037000004"],
		["Efe Five", "2348037000005"],
	];
	for (const [name, phone] of members) {
		const whatsapp = await rep.getByRole("link", { name: `Send on WhatsApp to ${name}` }).getAttribute("href");
		const ticket = await rep.getByRole("link", { name: `Open Ticket for ${name}` }).getAttribute("href");
		expect(ticket).toMatch(/^http:\/\/localhost:\d+\/t\/[A-Z2-7]{26}$/);
		expect(whatsapp).toMatch(new RegExp(`^https://wa\\.me/${phone}\\?text=`));
		expect(new URL(whatsapp!).searchParams.get("text")).toContain(ticket!);
	}

	await rep.getByRole("link", { name: "Your sales" }).click();
	await expect(rep.getByTestId("owed")).toHaveText("₦200,000");
	await expect(rep.getByRole("link", { name: `Squad ${squadName}` })).toBeVisible();
});

test("a Rep is told when another Squad already has the name, in any case", async () => {
	await rep.goto("/rep/squad");
	await fillSquad(rep, squadName.toUpperCase(), "Chidi Three");
	await rep.getByRole("button", { name: "Record Squad" }).click();

	await expect(rep).toHaveURL("/rep/squad");
	await expect(rep.getByRole("alert")).toHaveText(
		"Another Squad already has that name, so this Squad was not recorded. Ask the Squad for a different name.",
	);
});
