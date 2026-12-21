import { expect, test, type Page } from "@playwright/test";
import { blockBeacon } from "./staff-session";

// Online Registration against the local fake Paystack (test/e2e/fake-paystack.mjs).
// Needs no staff sign-in, so it spends none of the 30 daily sign-in links.

test.beforeEach(async ({ page }) => blockBeacon(page));

const tag = () => Math.random().toString(36).slice(2, 7);

/** Fills the Register form; the Turnstile test key solves itself with the dummy token. */
async function fillRegistration(page: Page, guest: string, plusOne: string | null) {
	await page.goto("/register?for=rave");
	await page.getByLabel("Full name", { exact: true }).fill(guest);
	await page.getByLabel("Phone", { exact: true }).fill("0803 000 0900");
	await page.getByLabel("Email", { exact: true }).fill("e2e-online-guest@example.test");
	if (plusOne) {
		await page.getByText("I'm bringing someone").click();
		await page.getByLabel("Their full name").fill(plusOne);
		await page.getByLabel("Their phone").fill("0803 000 0901");
	}
	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
}

/** Pays on the fake Paystack Checkout with one of its buttons. */
async function payOnCheckout(page: Page, button: "Pay" | "Pay, webhook late" | "Pay, webhook lost") {
	await page.getByRole("button", { name: "Pay ₦50,929" }).click();
	await expect(page.getByRole("heading", { name: "Fake Paystack Checkout" })).toBeVisible();
	await expect(page.locator("[data-amount]")).toHaveText("5092900");
	await page.getByRole("button", { name: button, exact: true }).click();
	await expect(page).toHaveURL(/\/register\/done\?/);
}

test("the Register form takes the Guest, an optional Plus-One and an unticked Mailing List box, behind Turnstile", async ({ page }) => {
	await page.goto("/register?for=rave");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Workout by day\.\s*Rave by night\./i);
	await expect(page.getByRole("heading", { level: 2, name: "Workout + after party" })).toBeVisible();
	await expect(page.getByLabel("Full name", { exact: true })).toBeVisible();
	await expect(page.getByLabel("Their full name")).toBeHidden();
	await expect(page.getByLabel("Tell me about the next Fit Africa Fest.")).not.toBeChecked();
	await expect(page.locator(".cf-turnstile")).toHaveAttribute("data-action", "register");
	await page.getByText("I'm bringing someone").click();
	await expect(page.getByLabel("Their full name")).toBeVisible();
	await expect(page.getByText("We keep your places for 30 minutes while you pay.")).toBeVisible();
});

test("a Guest with a Plus-One pays on Paystack Checkout and sees both Tickets", async ({ page }) => {
	const guest = `Online Guest ${tag()}`;
	const plusOne = `Online Plus ${tag()}`;
	await fillRegistration(page, guest, plusOne);

	await payOnCheckout(page, "Pay");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in");
	await expect(page.getByRole("status")).toContainText("Here are both tickets");
	const plusLink = page.getByRole("link", { name: `Open ticket for ${plusOne}` });
	const guestLink = page.getByRole("link", { name: `Open ticket for ${guest}` });
	await expect(guestLink).toBeVisible();
	// WhatsApp opens on the Guest's own chat to keep their Ticket, and on a chat with the Plus-One's phone for theirs.
	const plusUrl = (await plusLink.getAttribute("href"))!;
	await expect(page.getByRole("link", { name: "Save to my WhatsApp" })).toHaveAttribute(
		"href",
		`https://wa.me/2348030000900?text=${encodeURIComponent(`Fit Africa Fest ticket for Saturday 5 December at Welcome Centre. Show the QR code at the gate: ${await guestLink.getAttribute("href")}`)}`,
	);
	await expect(page.getByRole("link", { name: "Send to Online's WhatsApp" })).toHaveAttribute(
		"href",
		`https://wa.me/2348030000901?text=${encodeURIComponent(`Hi Online, here is your Fit Africa Fest ticket for Saturday 5 December at Welcome Centre. Show the QR code at the gate: ${plusUrl}`)}`,
	);
	// Add to calendar carries the Guest's own Ticket.
	await page.locator("summary", { hasText: "Add to calendar" }).click();
	await expect(page.getByRole("link", { name: "Apple Calendar or Outlook" })).toHaveAttribute(
		"href",
		`${new URL((await guestLink.getAttribute("href"))!).pathname}.ics`,
	);
	await plusLink.click();
	await expect(page.getByText("Plus-One", { exact: true })).toBeVisible();
	await expect(page.getByText(plusOne)).toBeVisible();
	// The Ticket page sends itself with no phone in the link, so WhatsApp asks whom to send it to.
	await expect(page.getByRole("link", { name: "Save or send to WhatsApp" })).toHaveAttribute(
		"href",
		`https://wa.me/?text=${encodeURIComponent(`Fit Africa Fest ticket for Saturday 5 December at Welcome Centre. Show the QR code at the gate: ${plusUrl}`)}`,
	);
});

test("the confirmation page keeps polling our server until a late payment confirmation arrives", async ({ page }) => {
	const guest = `Late Hook ${tag()}`;
	await fillRegistration(page, guest, null);

	await payOnCheckout(page, "Pay, webhook late");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Confirming your payment");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in", { timeout: 20_000 });
	await expect(page.getByRole("link", { name: `Open ticket for ${guest}` })).toBeVisible();
});

test("when the webhook never comes, our server asks Paystack itself and shows the Ticket", async ({ page }) => {
	const guest = `Lost Hook ${tag()}`;
	await fillRegistration(page, guest, null);

	await payOnCheckout(page, "Pay, webhook lost");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in", { timeout: 20_000 });
	await expect(page.getByRole("link", { name: `Open ticket for ${guest}` })).toBeVisible();
});

test("leaving Paystack without paying comes back to the form, saying nothing was charged", async ({ page }) => {
	await fillRegistration(page, `Cancel Guest ${tag()}`, null);
	await page.getByRole("button", { name: "Pay ₦50,929" }).click();
	await page.getByRole("button", { name: "Cancel", exact: true }).click();

	await expect(page).toHaveURL(/\/register\?cancelled=1$/);
	await expect(page.getByRole("status")).toContainText("nothing was charged");
});

test("a form with mistakes is refused, saying what to fix, and keeps what was typed and the Plus-One switch", async ({ page }) => {
	await page.goto("/register?for=rave");
	await page.getByLabel("Full name", { exact: true }).fill("Mistake Guest");
	await page.getByLabel("Phone", { exact: true }).fill("12");
	await page.getByText("I'm bringing someone").click();
	await page.getByLabel("Their full name").fill("Mistake Plus");
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	await page.getByRole("button", { name: "Pay ₦50,929" }).click();

	const alert = page.getByRole("alert");
	// Focus moves to the summary and the title says so, so a screen reader announces the refusal.
	await expect(alert).toBeFocused();
	await expect(page).toHaveTitle(/^Error: Get a ticket/);
	await expect(alert).toContainText("Check your phone number");
	await expect(alert).toContainText("Enter the email address your ticket should go to.");
	await expect(alert).toContainText("Check your Plus-One's phone number");
	await expect(alert).toContainText("Tick the box to agree to the Terms and Privacy.");
	await expect(page.getByLabel("Full name", { exact: true })).toHaveValue("Mistake Guest");
	await expect(page.getByLabel("Phone", { exact: true })).toHaveAttribute("aria-invalid", "true");
	await expect(page.getByLabel("Their full name")).toHaveValue("Mistake Plus");
});

test("the webhook refuses a missing or forged signature, and unknown references find nothing", async ({ request }) => {
	const body = JSON.stringify({ event: "charge.success", data: { reference: "ffa-forged-1", amount: 5000000 } });

	expect((await request.post("/api/paystack/webhook", { data: body, headers: { "Content-Type": "application/json" } })).status()).toBe(401);
	expect(
		(
			await request.post("/api/paystack/webhook", {
				data: body,
				headers: { "Content-Type": "application/json", "x-paystack-signature": "ab".repeat(64) },
			})
		).status(),
	).toBe(401);
	expect((await request.get("/api/register/status?ref=ffa-forged-1")).status()).toBe(404);
	expect((await request.get("/register/done?reference=ffa-forged-1")).status()).toBe(404);
});
