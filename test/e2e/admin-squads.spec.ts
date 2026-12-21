import { expect, test } from "@playwright/test";
import { localSql, newCode, newPhone, signInAsDoorStaff } from "./door-seed";
import { blockBeacon } from "./staff-session";

// The Admin Squads list and Rename (docs/specs/squads.md, Design > Admin).
// Until Squads can be paid end to end here, the Squads are written straight to
// the local D1 as `confirmPayment` leaves them: five paid Registrations and a
// Guest Ticket each. Writing to the D1 directly is why this spec runs with the
// Door specs (playwright.config.ts).

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** A paid Squad of five named `name`, the Lead first; returns the members' Registration ids. */
function seedPaidSquad(name: string, people: string[]): string[] {
	const squadId = crypto.randomUUID();
	const at = Date.now();
	const ids = people.map(() => crypto.randomUUID());
	const members = people
		.map((person, i) => {
			const phone = newPhone();
			return `INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, has_plus_one, amount_due, ticket_kobo, paid_at, created_at, squad_id)
				VALUES (${q(ids[i])}, 'paid', 'online', ${q(person)}, ${q(phone)}, ${i === 0 ? q(`e2e-squad-${ids[i].slice(0, 8)}@example.test`) : "NULL"}, 0, 4000000, 4000000, ${at}, ${at}, ${q(squadId)});
				INSERT INTO tickets (id, registration_id, kind, name, phone, code, created_at)
				VALUES (${q(crypto.randomUUID())}, ${q(ids[i])}, 'guest', ${q(person)}, ${q(phone)}, ${q(newCode())}, ${at});`;
		})
		.join("\n");
	localSql(`INSERT INTO squads (id, name, name_key, channel, created_at) VALUES (${q(squadId)}, ${q(name)}, ${q(name.toLowerCase())}, 'online', ${at});
		${members}
		UPDATE squads SET lead_registration_id = ${q(ids[0])} WHERE id = ${q(squadId)};`);
	return ids;
}

const tag = () => Math.random().toString(36).slice(2, 6);

test("an Admin finds Squads in the menu, sees a shared name flagged, renames one, and reaches a member's guest page", async ({ browser }, testInfo) => {
	const t = tag();
	const first = seedPaidSquad(`Ikoyi Crew ${t}`, [`Ada Lead ${t}`, `Bisi ${t}`, `Chidi ${t}`, `Dayo ${t}`, `Efe ${t}`]);
	// A late payment: paid after another Squad took the name, in other capitals.
	seedPaidSquad(`IKOYI CREW ${t}`, [`Kemi Lead ${t}`, `Lara ${t}`, `Musa ${t}`, `Nike ${t}`, `Ola ${t}`]);

	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	await signInAsDoorStaff(context, String(testInfo.project.use.baseURL), "Squads Admin", "admin");
	const page = await context.newPage();
	await blockBeacon(page);
	const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

	// From the phone's More sheet, which lists every Admin page.
	await page.goto("/admin");
	await page.getByRole("navigation", { name: "Admin shortcuts" }).getByRole("button", { name: "More" }).click();
	await page.locator("#more").getByRole("link", { name: "Squads" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Squads");

	const squads = page.getByRole("list", { name: "Squads" });
	const firstSquad = squads.getByRole("listitem").filter({ hasText: `Ada Lead ${t}` }).first();
	const lateSquad = squads.getByRole("listitem").filter({ hasText: `Kemi Lead ${t}` }).first();
	await expect(firstSquad.getByText("Another paid Squad has this name. Rename one of them.")).toBeVisible();
	await expect(lateSquad.getByText("Another paid Squad has this name. Rename one of them.")).toBeVisible();
	await expect(firstSquad).toContainText(`Squad Lead: Ada Lead ${t}. Online. Paid`);
	await expect(page.getByRole("list", { name: `Members of Ikoyi Crew ${t}`, exact: true }).getByRole("listitem")).toHaveCount(5);
	expect(await fits()).toBe(true);

	// A name another Squad has, in any capitals, is refused.
	await lateSquad.getByLabel("New name").fill(`ikoyi crew ${t}`);
	await lateSquad.getByRole("button", { name: /^Rename/ }).click();
	await expect(page.getByRole("alert")).toHaveText("Another Squad already has that name, even if its capital letters differ. Choose a different name.");

	const renamed = squads.getByRole("listitem").filter({ hasText: `Kemi Lead ${t}` }).first();
	await renamed.getByLabel("New name").fill(`Lekki Lions ${t}`);
	await renamed.getByRole("button", { name: /^Rename/ }).click();
	await expect(page.getByRole("status")).toHaveText("Squad renamed. Each member's Ticket shows the new name.");
	await expect(page.getByText("Another paid Squad has this name. Rename one of them.")).toHaveCount(0);
	await expect(page.getByRole("list", { name: `Members of Lekki Lions ${t}`, exact: true })).toBeVisible();

	// A member's guest page names and links their Squad, and offers no Plus-One.
	await page.getByRole("list", { name: `Members of Ikoyi Crew ${t}`, exact: true }).getByRole("link", { name: `Bisi ${t}` }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/guests/${first[1]}$`));
	await expect(page.getByTestId("squad")).toContainText(`Member of Ikoyi Crew ${t}`);
	await expect(page.getByText("None. A Squad member cannot have a Plus-One.")).toBeVisible();
	await expect(page.getByText("Their ₦40,000 Squad share then shows on the Refunds list", { exact: false })).toBeVisible();
	await expect(page.getByRole("button", { name: "Add Plus-One" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Change Guest's name" })).toBeVisible();
	expect(await fits()).toBe(true);
	await page.getByTestId("squad").getByRole("link", { name: `Ikoyi Crew ${t}` }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Squads");

	// People names each member's Squad.
	await page.goto(`/admin/guests?q=${encodeURIComponent(`Lara ${t}`)}`);
	await expect(page.getByRole("list", { name: "People" })).toContainText(`Guest in the Squad Lekki Lions ${t}`);
	await context.close();
});

test("Door staff can neither see nor rename Squads", async ({ browser }, testInfo) => {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	await signInAsDoorStaff(context, String(testInfo.project.use.baseURL));
	const page = await context.newPage();
	await blockBeacon(page);

	expect((await page.request.get("/admin/squads", { maxRedirects: 0 })).status()).toBe(403);
	expect((await page.request.post("/admin/squads", { maxRedirects: 0, form: { squad: "x", name: "Rude" } })).status()).toBe(403);
	await context.close();
});
