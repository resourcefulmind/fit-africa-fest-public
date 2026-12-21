import { expect, test } from "@playwright/test";
import { localSql, newCode, newPhone, signInAsDoorStaff, ticketsSql } from "./door-seed";
import { blockBeacon } from "./staff-session";

// People (docs/specs/people.md): every Holder in one list. The Holders are
// written straight to the local D1, so this spec runs with the Door specs
// (playwright.config.ts).

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
// Letters only: four digits would also be read as the last 4 digits of a phone.
const tag = () => Math.random().toString(36).slice(2, 6).replace(/\d/g, "x");

function seedPass(name: string, phone: string, { minor = false } = {}): string {
	const code = newCode();
	localSql(`INSERT INTO sweat_passes (id, code, name, phone, email, for_minor, created_at)
		VALUES (${q(crypto.randomUUID())}, ${q(code)}, ${q(name)}, ${q(phone)}, ${q(`e2e-people-${crypto.randomUUID().slice(0, 8)}@example.test`)}, ${minor ? 1 : 0}, ${Date.now()});`);
	return code;
}

// Saturday 5 December 2026, by the clock in Lagos.
const onTheDay = (time: string) => Date.parse(`2026-12-05T${time}:00+01:00`);

/** A Check-in as a Door phone syncs it, by the Admin who seeded the rest. */
function seedCheckIn(part: "sweat" | "rave", code: string, time: string) {
	localSql(`INSERT INTO checkins (part, code, scanned_at, device_id, staff_id, synced_at)
		VALUES ('${part}', ${q(code)}, ${onTheDay(time)}, 'e2e-people-phone', (SELECT id FROM staff ORDER BY id DESC LIMIT 1), ${onTheDay(time)});`);
}

test("an Admin sees Ticket holders and Free Workout Pass holders in one list with who Arrived, filters and searches it, and downloads it", async ({ browser }, testInfo) => {
	const t = tag();
	const passPhone = newPhone();
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	await signInAsDoorStaff(context, String(testInfo.project.use.baseURL), "People Admin", "admin");
	// A cancelled Registration names the staff member who cancelled it, so the Admin exists first.
	const bola = newCode();
	localSql(ticketsSql({ name: `Bola Guest ${t}`, code: bola }, { name: `Ade Plus ${t}`, code: newCode() }));
	localSql(ticketsSql({ name: `Gone Guest ${t}`, code: newCode() }, undefined, { cancelled: true }));
	const amaka = seedPass(`Amaka Sweat ${t}`, passPhone);
	seedPass(`Tolu Child ${t}`, newPhone(), { minor: true });
	// Who Arrived: Amaka in the morning, Bola in the morning and at night, Ade not yet.
	seedCheckIn("sweat", amaka, "07:05");
	seedCheckIn("sweat", bola, "07:40");
	seedCheckIn("rave", bola, "20:45");
	const page = await context.newPage();
	await blockBeacon(page);
	const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

	// The dashboard says how many are Expected at the Morning Workout.
	await page.goto("/admin");
	await expect(page.getByTestId("expected")).toHaveText(/^Morning Workout expected: \d+ \(\d+ with a Ticket, \d+ with a Free Workout Pass\)\. See everyone$/);
	await expect(page.getByTestId("arrived").first()).toHaveText(/^Arrived at the Morning Workout: \d+ of \d+ with a Ticket, \d+ of \d+ with a Free Workout Pass\.$/);
	await expect(page.getByTestId("arrived").nth(1)).toHaveText(/^Arrived at The Rave: \d+ of \d+ with a Ticket\.$/);

	// People replaces Guests in the menu.
	await page.getByRole("navigation", { name: "Admin shortcuts" }).getByRole("button", { name: "More" }).click();
	await expect(page.locator("#more").getByRole("link", { name: "Guests", exact: true })).toHaveCount(0);
	await page.locator("#more").getByRole("link", { name: "People", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("People");
	// The list shows 100 at a time by name, and a full run holds more, so this run's rows may sit past the first page.
	await page.goto("/admin/people?show=1000");

	const people = page.getByRole("list", { name: "People" });
	// By the exact name, so a Plus-One's row ("Plus-One of ...") is not their Guest's.
	const row = (name: string) => people.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
	await expect(row(`Bola Guest ${t}`)).toContainText("Guest");
	await expect(row(`Ade Plus ${t}`)).toContainText(`Plus-One of Bola Guest ${t}`);
	await expect(row(`Amaka Sweat ${t}`)).toContainText(`Free Workout Pass, phone ending ${passPhone.slice(-4)}`);
	await expect(row(`Tolu Child ${t}`)).toContainText("Free Workout Pass, under 18");
	await expect(row(`Gone Guest ${t}`)).toHaveCount(0);
	await expect(row(`Bola Guest ${t}`)).toContainText("Morning Workout: 07:40, The Rave: 20:45");
	await expect(row(`Ade Plus ${t}`)).toContainText("Morning Workout: not yet, The Rave: not yet");
	await expect(row(`Amaka Sweat ${t}`)).toContainText("Morning Workout: 07:05");
	await expect(row(`Amaka Sweat ${t}`)).not.toContainText("The Rave");
	expect(await fits()).toBe(true);

	// The filters' counts add up to everyone.
	const filters = page.getByRole("navigation", { name: "Show" });
	const count = async (name: RegExp) => Number((await filters.getByRole("link", { name }).textContent())!.match(/\d+/)![0]);
	expect((await count(/^Tickets/)) + (await count(/^Free Workout Passes/))).toBe(await count(/^Everyone/));

	await filters.getByRole("link", { name: /^Free Workout Passes/ }).click();
	await expect(filters.getByRole("link", { name: /^Free Workout Passes/ })).toHaveAttribute("aria-current", "page");
	// The filter opens the first 100 again, so every pass is shown before looking for this run's.
	await page.goto("/admin/people?type=passes&show=1000");
	await expect(row(`Amaka Sweat ${t}`)).toBeVisible();
	await expect(row(`Bola Guest ${t}`)).toHaveCount(0);

	// Find someone as you type: part of a name narrows the list without Search, and clearing it brings the list back.
	await filters.getByRole("link", { name: /^Everyone/ }).click();
	await expect(filters.getByRole("link", { name: /^Everyone/ })).toHaveAttribute("aria-current", "page");
	const everyone = await people.getByRole("listitem").count();
	const box = page.getByLabel("Find someone");
	await box.pressSequentially("Amaka Swe", { delay: 50 });
	await expect(row(`Amaka Sweat ${t}`)).toBeVisible();
	await expect(row(`Bola Guest ${t}`)).toBeHidden();
	await box.pressSequentially(`at ${t}`, { delay: 50 });
	await expect(people.getByRole("listitem").filter({ visible: true })).toHaveCount(1);
	await expect(page.getByTestId("found")).toHaveText(`1 person matches "Amaka Sweat ${t}".`);
	// A search nobody matches says so.
	await box.fill(`${t} bola`);
	await expect(page.getByTestId("found")).toHaveText(`Nobody matches "${t} bola".`);
	await box.fill("");
	await expect(people.getByRole("listitem").filter({ visible: true })).toHaveCount(everyone);
	await expect(page.getByTestId("found")).toHaveText("");
	await expect(page).toHaveURL(/\/admin\/people$/);
	// A search that can't reach the server says so and leaves the whole list showing, not the rows it had hidden.
	await page.route(/\/admin\/people\?/, (route) => (route.request().resourceType() === "fetch" ? route.abort() : route.continue()));
	await box.pressSequentially("Amaka", { delay: 50 });
	await expect(page.getByTestId("found")).toHaveText("The search didn't finish. Press Search to try again.");
	await expect(people.getByRole("listitem").filter({ visible: true })).toHaveCount(everyone);
	await page.unroute(/\/admin\/people\?/);
	await box.fill("");
	await filters.getByRole("link", { name: /^Free Workout Passes/ }).click();
	await expect(filters.getByRole("link", { name: /^Free Workout Passes/ })).toHaveAttribute("aria-current", "page");

	// Search by the last 4 digits of a phone, keeping the filter.
	await page.getByLabel("Find someone").fill(passPhone.slice(-4));
	await page.getByRole("button", { name: "Search" }).click();
	await expect(page).toHaveURL(/type=passes/);
	await expect(row(`Amaka Sweat ${t}`)).toBeVisible();

	// The old Guests page forwards to People with only Tickets, keeping a search.
	await page.goto(`/admin/guests?q=${encodeURIComponent(`Bola Guest ${t}`)}`);
	await expect(page).toHaveURL(new RegExp(`/admin/people\\?type=tickets&q=Bola`));
	await expect(row(`Bola Guest ${t}`)).toBeVisible();
	await expect(row(`Amaka Sweat ${t}`)).toHaveCount(0);

	// A Ticket opens its Guest page; a Free Workout Pass is not a link.
	await row(`Bola Guest ${t}`).getByRole("link", { name: `Bola Guest ${t}` }).click();
	await expect(page).toHaveURL(/\/admin\/guests\/[0-9a-f-]{36}$/);

	// Everyone in one CSV.
	const csv = await page.request.get("/admin/people.csv");
	expect(csv.headers()["content-type"]).toBe("text/csv; charset=utf-8");
	expect(csv.headers()["content-disposition"]).toMatch(/^attachment; filename="fit-africa-fest-people-\d{4}-\d{2}-\d{2}\.csv"$/);
	const text = await csv.text();
	expect(text).toContain(`"Amaka Sweat ${t}","Free Workout Pass","No"`);
	expect(text).toContain(`"Ade Plus ${t}","Plus-One","No","","Bola Guest ${t}"`);
	expect(text).not.toContain(`Gone Guest ${t}`);
	expect(text).toMatch(new RegExp(`"Amaka Sweat ${t}",.*,"5 Dec 2026, 07:05",""\r\n`));
	expect(text).toMatch(new RegExp(`"Bola Guest ${t}",.*,"5 Dec 2026, 07:40","5 Dec 2026, 20:45"\r\n`));

	await context.close();
});
