import { expect, test } from "@playwright/test";
import { localSql, newCode, newPhone } from "./door-seed";

// A Squad member's Ticket page (docs/specs/squads.md, Design > Pages): the
// Squad is written straight to the local D1 as paid, the way confirmPayment
// leaves it, so this spends no sign-in link and no Paystack checkout. The
// run's reset (playwright.config.ts) clears Squads, Registrations and Tickets.

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** A paid Squad of five named `name`, each with a Guest Ticket; the codes in form order, the Lead first. */
function seedPaidSquad(name: string): string[] {
	const squadId = crypto.randomUUID();
	const at = Date.now();
	const people = ["Ada Lead", "Bisi Two", "Chidi Three", "Dayo Four", "Efe Five"].map((guest) => ({
		id: crypto.randomUUID(),
		guest,
		phone: newPhone(),
		code: newCode(),
	}));
	localSql(`
		INSERT INTO squads (id, name, name_key, channel, created_at) VALUES (${quote(squadId)}, ${quote(name)}, ${quote(name.toLowerCase())}, 'online', ${at});
		${people
			.map(
				(p) => `
		INSERT INTO registrations (id, status, channel, guest_name, guest_phone, has_plus_one, amount_due, ticket_kobo, paid_at, created_at, squad_id)
		VALUES (${quote(p.id)}, 'paid', 'online', ${quote(p.guest)}, ${quote(p.phone)}, 0, 4000000, 4000000, ${at}, ${at}, ${quote(squadId)});
		INSERT INTO tickets (id, registration_id, kind, name, phone, code, created_at)
		VALUES (${quote(crypto.randomUUID())}, ${quote(p.id)}, 'guest', ${quote(p.guest)}, ${quote(p.phone)}, ${quote(p.code)}, ${at});`,
			)
			.join("")}
		UPDATE squads SET lead_registration_id = ${quote(people[0].id)} WHERE id = ${quote(squadId)};`);
	return people.map((p) => p.code);
}

test("a Squad member's Ticket names the Squad and lets them join the Mailing List themselves", async ({ page }) => {
	const name = `Yaba ${Math.random().toString(36).slice(2, 6)}`;
	const [, member] = seedPaidSquad(name);

	await page.goto(`/t/${member}`);

	await expect(page.getByTestId("squad").locator("dt")).toHaveText("Squad");
	await expect(page.getByTestId("squad").locator("dd")).toHaveText(name);
	const mailing = page.getByRole("region", { name: "Hear about next year" });
	await expect(mailing).toContainText("You are not on the Mailing List.");
	await mailing.getByRole("button", { name: "Join the Mailing List" }).click();
	await expect(mailing).toContainText("You are on the Mailing List");
	await expect(mailing.getByRole("button", { name: "Leave the Mailing List" })).toBeVisible();
});

test("the Squad Lead's Ticket names the Squad and asks nothing about the Mailing List", async ({ page }) => {
	const name = `Ikeja ${Math.random().toString(36).slice(2, 6)}`;
	const [lead] = seedPaidSquad(name);

	await page.goto(`/t/${lead}`);

	await expect(page.getByTestId("squad").locator("dd")).toHaveText(name);
	await expect(page.getByRole("region", { name: "Hear about next year" })).toHaveCount(0);
});
