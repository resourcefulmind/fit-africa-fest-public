import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { adminSlot, blockBeacon, signIn } from "./staff-session";

// Online Takings near the Paystack Starter limit and the refund list. Takings
// this high close online checkout for everyone, so this file runs in its own
// Playwright project after the phone and desktop projects have finished
// (playwright.config.ts), and removes what it wrote. Payments of millions of
// naira cannot come through the ₦50,000 Register form, so they are written to
// the local D1 the way a verified payment is. One Admin (slot 9 on desktop,
// address index 19), signed in once.
test.describe.configure({ mode: "serial" });

const ID = "e2e-takings";
const LATE = `${ID}-late`;
const BIG = `${ID}-big`;

function localSql(sql: string): void {
	execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--command", sql], {
		stdio: "pipe",
	});
}

const removeSeed = `DELETE FROM payments WHERE registration_id LIKE '${ID}-%';
	DELETE FROM payment_attempts WHERE registration_id LIKE '${ID}-%';
	DELETE FROM registrations WHERE id LIKE '${ID}-%';
	DELETE FROM squads WHERE id LIKE '${ID}-%';`;

const paid = (id: string, status: "paid" | "needs_refund", name: string, phone: string, amountKobo: number | string, at: number) => `
	INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due,
	                           paystack_reference, payment_attempts, paid_at, hold_expires_at, created_at)
	VALUES ('${id}', '${status}', 'online', '${name}', '${phone}', '${id}@example.test', ${amountKobo},
	        'ffa-${id}-1', 1, ${status === "paid" ? at : "NULL"}, ${at}, ${at});
	INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, created_at)
	VALUES ('ffa-${id}-1', '${id}', 1, ${amountKobo}, ${at});
	INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, verified_at, raw)
	VALUES ('ffa-${id}-1', '${id}', ${amountKobo}, 'NGN', 'card', ${at}, '{}');`;

let admin: Page;

test.beforeAll(async ({ browser }, testInfo) => {
	const now = Date.now();
	// Tops Online Takings up to ₦7,950,000.01, whatever the earlier projects
	// paid online: one more ₦50,000 ticket would pass ₦8,000,000. The payments
	// row is inserted last, so all three rows read the same sum.
	const topUp = "(SELECT 795000001 - COALESCE(SUM(amount_kobo), 0) FROM payments)";
	localSql(
		removeSeed +
			paid(LATE, "needs_refund", "Late Payer Seed", "2348030009981", 5_000_000, now - 60_000) +
			paid(BIG, "paid", "Takings Seed", "2348030009980", topUp, now - 3_600_000),
	);
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	admin = await context.newPage();
	await blockBeacon(admin);
	await signIn(admin, adminSlot(testInfo, 9));
});

test.afterAll(async () => {
	await admin?.context().close();
	localSql(removeSeed);
});

test("Admin sees Online Takings against ₦8,000,000, with the warning past ₦6,500,000", async () => {
	await admin.goto("/admin");

	const takings = admin.getByRole("region", { name: "Online Takings" });
	await expect(takings.getByTestId("takings")).toHaveText("₦7,950,000.01 of the ₦8,000,000 Paystack limit");
	await expect(takings.getByRole("status")).toContainText("Online Takings have passed ₦6,500,000");
	await expect(takings.getByRole("status")).toContainText(
		"₦49,999.99 left before ₦8,000,000: not enough for another online payment of ₦50,929, so online checkout has closed.",
	);

	// The warning is also the first thing that needs action, linking down to the panel.
	const needs = admin.getByTestId("needs-action");
	await expect(needs.getByRole("listitem").first()).toContainText("Online Takings past ₦6,500,000");
	await expect(needs.getByRole("link", { name: /Refund due/ })).toContainText("₦50,000 to Late Payer Seed, paid after the Hold ended");
	await expect(admin.getByRole("navigation", { name: "Admin", exact: true }).getByRole("link", { name: "Refunds, 1 to refund" })).toBeVisible();
});

/** A naira figure on the page as a number of naira. */
const nairaOf = (text: string | null) => Number((text ?? "").replace(/[^\d.]/g, ""));

test("the dashboard's figures move by exactly one known Assisted Sale, read from D1", async () => {
	// This project runs alone, after the phone and desktop projects, so nothing else sells meanwhile.
	await admin.goto("/admin");
	const me = (await admin.locator(".who span").first().textContent())!.split(" · ")[0].trim();
	const read = async () => {
		const assisted = admin.getByTestId("channel-assisted").locator("td");
		const myRow = admin.getByTestId("rep-balances").getByRole("row").filter({ hasText: me });
		return {
			sold: Number(await admin.getByTestId("places-sold").textContent()),
			guests: Number(await admin.getByTestId("guests").textContent()),
			plusOnes: Number(await admin.getByTestId("plus-ones").textContent()),
			assistedRegistrations: Number(await assisted.nth(0).textContent()),
			assistedPlaces: Number(await assisted.nth(1).textContent()),
			assistedMoney: nairaOf(await admin.getByTestId("assisted-money").textContent()),
			totalMoney: nairaOf(await admin.getByTestId("total-money").textContent()),
			owed: (await myRow.count()) === 0 ? 0 : nairaOf(await myRow.locator("td").last().textContent()),
		};
	};
	const before = await read();

	const guest = `Dashboard Sale ${Math.random().toString(36).slice(2, 6)}`;
	await admin.goto("/rep");
	await admin.getByLabel("Guest's name").fill(guest);
	await admin.getByLabel("Phone", { exact: true }).fill("0803 000 0071");
	await admin.getByLabel("Cash").check();
	await admin.getByLabel("Add a Plus-One").check();
	await admin.getByLabel("Plus-One's name").fill(`${guest} Plus`);
	await admin.getByLabel("Plus-One's phone").fill("0803 000 0072");
	await admin.getByRole("button", { name: "Record sale" }).click();
	await expect(admin).toHaveURL(/\/rep\/sales\/[0-9a-f-]{36}\?recorded=1$/);

	await admin.goto("/admin");
	expect(await read()).toEqual({
		sold: before.sold + 2,
		guests: before.guests + 1,
		plusOnes: before.plusOnes + 1,
		assistedRegistrations: before.assistedRegistrations + 1,
		assistedPlaces: before.assistedPlaces + 2,
		assistedMoney: before.assistedMoney + 50_000,
		totalMoney: before.totalMoney + 50_000,
		owed: before.owed + 50_000,
	});
	const entry = admin.getByTestId("activity").getByRole("listitem").filter({ hasText: guest });
	await expect(entry).toContainText("Assisted Sale recorded");
	await expect(entry).toContainText(`${guest}, with a Plus-One, paid in cash`);
	await expect(entry).toContainText(me);
});

test("a Guest is told to register with a Rep once online checkout would pass the limit", async ({ browser }, testInfo) => {
	const guest = await browser.newPage({ ...testInfo.project.use });
	await blockBeacon(guest);
	await guest.goto("/register?for=rave");

	await expect(guest.getByRole("heading", { name: "Register with a Rep" })).toBeVisible();
	await expect(guest.getByText("one of the committee members who sell in person, can register you now")).toBeVisible();
	await expect(guest.getByText("Not sure who your Rep is? Email hello@fitafricafest.com.")).toBeVisible();
	await expect(guest.getByRole("button", { name: /Pay/ })).toHaveCount(0);
	await guest.close();
});

test("Admin refunds a late payment by hand, and the refund is logged", async () => {
	await admin.goto("/admin");
	await admin.getByTestId("needs-action").getByRole("link", { name: /Refund due/ }).click();
	await expect(admin.getByRole("heading", { level: 1 })).toHaveText("Refunds");

	const due = admin.getByRole("list", { name: "To refund" }).getByRole("listitem").filter({ hasText: "Late Payer Seed" });
	await expect(due).toContainText("₦50,000");
	await expect(due).toContainText(`ffa-${LATE}-1`);
	await expect(due).toContainText("+2348030009981");
	await expect(due).toContainText(`${LATE}@example.test`);
	await expect(due).toContainText("Paid after the Hold ended");

	await due.getByLabel("Note").fill("Refunded from the Paystack dashboard");
	await due.getByRole("button", { name: "Mark refunded" }).click();

	await expect(admin.getByRole("status")).toHaveText("Refund recorded for Late Payer Seed, ₦50,000.");
	await expect(admin.getByRole("list", { name: "Refunded" })).toContainText("Refunded from the Paystack dashboard");
	await expect(admin.getByRole("list", { name: "To refund" }).getByText("Late Payer Seed")).toHaveCount(0);

	await admin.setViewportSize({ width: 412, height: 839 });
	expect(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Payment refunded by hand").first()).toBeVisible();
});

/**
 * A paid Squad whose second member an Admin cancelled, written as
 * `confirmPayment` and `cancelRegistration` leave it: the Squad's one
 * ₦202,150 payment on the Squad Lead's Registration, and the member's ₦40,000
 * Squad share.
 */
const cancelledSquadMember = (at: number) => `
	INSERT INTO squads (id, name, name_key, channel, created_at) VALUES ('${ID}-squad', 'Seed Squad', 'seed squad', 'online', ${at});
	INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due, ticket_kobo, squad_id,
	                           paystack_reference, payment_attempts, paid_at, hold_expires_at, created_at)
	VALUES ('${ID}-squad-lead', 'paid', 'online', 'Lead Squad Seed', '2348030009970', 'squad-lead@example.test', 4000000, 4000000, '${ID}-squad',
	        'ffa-${ID}-squad-lead-1', 1, ${at}, ${at}, ${at});
	INSERT INTO registrations (id, status, channel, guest_name, guest_phone, guest_email, amount_due, ticket_kobo, squad_id,
	                           paid_at, hold_expires_at, created_at, cancelled_at, cancelled_by, cancel_note)
	VALUES ('${ID}-squad-bisi', 'cancelled', 'online', 'Bisi Squad Seed', '2348030009971', NULL, 4000000, 4000000, '${ID}-squad',
	        ${at}, ${at}, ${at}, ${at}, (SELECT MIN(id) FROM staff WHERE role = 'admin'), 'Asked on WhatsApp');
	UPDATE squads SET lead_registration_id = '${ID}-squad-lead' WHERE id = '${ID}-squad';
	INSERT INTO payment_attempts (reference, registration_id, attempt, amount_kobo, created_at)
	VALUES ('ffa-${ID}-squad-lead-1', '${ID}-squad-lead', 1, 20215000, ${at});
	INSERT INTO payments (reference, registration_id, amount_kobo, currency, channel, verified_at, raw)
	VALUES ('ffa-${ID}-squad-lead-1', '${ID}-squad-lead', 20215000, 'NGN', 'card', ${at}, '{"customer":{"email":"squad-lead@example.test"}}');`;

test("Admin refunds a cancelled Squad member's share, not the Squad's whole payment", async () => {
	localSql(cancelledSquadMember(Date.now()));
	await admin.goto("/admin/refunds");

	const toRefund = admin.getByRole("list", { name: "To refund" });
	const due = toRefund.getByRole("listitem").filter({ hasText: "Bisi Squad Seed" });
	await expect(due).toContainText("Bisi Squad Seed, ₦40,000");
	await expect(due).toContainText("Cancelled Squad member: refund their Squad share only, not the Squad's whole payment");
	await expect(due).toContainText(`ffa-${ID}-squad-lead-1`);
	await expect(due).toContainText("Paid by the Squad Lead, squad-lead@example.test, for the whole Squad.");
	await expect(toRefund.getByText("₦202,150")).toHaveCount(0);

	await due.getByLabel("Note").fill("Refunded ₦40,000 from the Paystack dashboard");
	await due.getByRole("button", { name: "Mark refunded" }).click();

	await expect(admin.getByRole("status")).toHaveText("Refund recorded for Bisi Squad Seed, ₦40,000.");
	const refunded = admin.getByRole("list", { name: "Refunded" }).getByRole("listitem").filter({ hasText: "Bisi Squad Seed" });
	await expect(refunded).toContainText("Squad share of the Squad's payment");
	await expect(refunded).toContainText("Refunded ₦40,000 from the Paystack dashboard");
	await expect(toRefund.getByText("Bisi Squad Seed")).toHaveCount(0);

	await admin.goto("/admin/audit");
	await expect(admin.getByText("Squad share refunded by hand").first()).toBeVisible();
});
