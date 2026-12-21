import { expect, test, type Page } from "@playwright/test";
import { blockBeacon } from "./staff-session";

// The free Sweat Pass (#43, docs/specs/sweat-pass.md). Sign-up needs no staff
// sign-in, so it spends none of the 30 daily sign-in links; the dashboard's
// count is checked in admin-settings.spec.ts with its Admin.

test.beforeEach(async ({ page }) => blockBeacon(page));

// Passes outlive a run, so every phone and email is new each time.
const digits = () => String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0");
const person = () => {
	const d = digits();
	return { phone: `0803 ${d.slice(0, 3)} ${d.slice(3)}`, email: `e2e-sweat-${d}@example.test` };
};

/** Opens Register, which starts on the Free Workout Pass, and fills its form; the Turnstile test key solves itself. */
async function fillSweat(page: Page, name: string, who: { phone: string; email: string }, options: { minor?: boolean } = {}) {
	await page.goto("/register");
	await expect(page.getByRole("heading", { level: 2, name: "Your Free Workout Pass" })).toBeVisible();
	await page.getByLabel("Full name", { exact: true }).fill(name);
	await page.getByLabel("Phone", { exact: true }).fill(who.phone);
	await page.getByLabel("Email", { exact: true }).fill(who.email);
	if (options.minor) await page.getByLabel(/I'm signing up a child aged 13 to 17/).check();
	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	// On a phone the page now opens above the form, and a click that scrolls as it goes can land on the
	// Turnstile box just above the button, so the button is brought into view first.
	await page.getByRole("button", { name: "Sign up free" }).scrollIntoViewIfNeeded();
}

test("Register opens on the Free Workout Pass, beside the ticket for the after party", async ({ page }) => {
	await page.goto("/register");

	const free = page.getByRole("link", { name: /^Free Workout Pass/ });
	await expect(free).toContainText("Free");
	await expect(free).toContainText("Accreditation from 6am, we move at 7, done by 11am. Bring anyone aged 13 and over.");
	await expect(free).toContainText("Chosen");
	const ticket = page.getByRole("link", { name: /^Workout \+ after party/ });
	await expect(ticket).toContainText("You and a Plus\u2011One.");
	await expect(ticket).toHaveAttribute("href", "/register?for=rave#rave");
	// Without a choice, the page is the free one.
	await expect(page.getByRole("heading", { level: 2, name: "Your Free Workout Pass" })).toBeVisible();
	await expect(page.getByRole("heading", { level: 2, name: "Workout + after party" })).toHaveCount(0);

	await ticket.click();
	await expect(page.getByRole("heading", { level: 2, name: "Workout + after party" })).toBeVisible();
	await expect(page.getByRole("heading", { level: 2, name: "Your Free Workout Pass" })).toHaveCount(0);
});

test("Home's sign-up form, straight under the hero, gives a Free Workout Pass", async ({ page }) => {
	const who = person();
	await page.goto("/");
	await page.locator("[data-hero-free]").filter({ visible: true }).click();
	await expect(page).toHaveURL(/#sign-up$/);

	const form = page.locator("[data-home-sign-up]");
	await form.getByLabel("Full name", { exact: true }).fill("Home Sweat");
	await form.getByLabel("Phone", { exact: true }).fill(who.phone);
	await form.getByLabel("Email", { exact: true }).fill(who.email);
	await form.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(form.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	await form.getByRole("button", { name: "Sign up free" }).scrollIntoViewIfNeeded();
	await form.getByRole("button", { name: "Sign up free" }).click();

	await expect(page).toHaveURL(/\/t\/[A-Z2-7]{26}$/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in for the Morning Workout.");
	await expect(page.locator("article.ticket")).toContainText("Home Sweat");
});

test("a person gets a Free Workout Pass, sees it at once, and is invited to The Rave", async ({ page }) => {
	await fillSweat(page, "Bisi Sweat", person());
	await page.getByRole("button", { name: "Sign up free" }).click();

	await expect(page).toHaveURL(/\/t\/[A-Z2-7]{26}$/);
	const code = new URL(page.url()).pathname.split("/").at(-1)!;
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in for the Morning Workout.");
	await expect(page.locator("article.ticket")).toContainText("Free Workout Pass");
	await expect(page.locator("article.ticket")).toContainText("Bisi Sweat");
	await expect(page.locator("article.ticket")).toContainText("Morning Workout only");
	await expect(page.getByRole("img", { name: "QR code for this Free Workout Pass" })).toBeVisible();
	await expect(page.getByRole("link", { name: "Save or send to WhatsApp" })).toHaveAttribute(
		"href",
		`https://wa.me/?text=${encodeURIComponent(`Fit Africa Fest Free Workout Pass for Saturday 5 December at Welcome Centre. Show the QR code at the gate: ${page.url()}`)}`,
	);
	const rave = page.locator("[data-rave]");
	await expect(rave.getByRole("heading", { name: "You work out by day. Now rave by night." })).toBeVisible();
	await expect(rave.getByRole("link", { name: "I'm in for the rave" })).toHaveAttribute("href", `/register?pass=${code}#rave`);
});

test("a second sign-up with the same phone shows no pass and sends the first one again", async ({ page }) => {
	const who = person();
	await fillSweat(page, "First Sweat", who);
	await page.getByRole("button", { name: "Sign up free" }).click();
	await expect(page).toHaveURL(/\/t\//);

	await fillSweat(page, "Someone Else", { phone: who.phone, email: person().email });
	await page.getByRole("button", { name: "Sign up free" }).click();

	await expect(page.locator("[data-sweat-resent]")).toContainText(`You already have a Free Workout Pass. We've sent it again to e•••@example.test.`);
	await expect(page.locator("article.ticket")).toHaveCount(0);
});

test("a parent signs up a child, whose pass offers no Rave", async ({ page }) => {
	await fillSweat(page, "Tolu Sweat", person(), { minor: true });
	await page.getByRole("button", { name: "Sign up free" }).click();

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in for the Morning Workout.");
	await expect(page.locator("article.ticket")).toContainText("Tolu Sweat");
	await expect(page.locator("[data-rave]")).toHaveCount(0);
});

test("the Free Workout Pass form names what is missing", async ({ page }) => {
	await page.goto("/register?for=sweat");
	await page.getByRole("button", { name: "Sign up free" }).click();

	await expect(page).toHaveTitle(/^Error: Sign up free/);
	const summary = page.getByRole("alert");
	await expect(summary).toContainText("Enter the full name of the person coming");
	await expect(summary).toContainText("Check the phone number");
	await expect(summary).toContainText("Enter the email address the Free Workout Pass should go to.");
	await expect(summary).toContainText("Tick the box to agree to the Terms and Privacy.");
});

test("I'm in for the rave fills in Register from the pass, and paying with the same phone upgrades it", async ({ page }) => {
	const who = person();
	await fillSweat(page, "Rave Upgrader", who);
	await page.getByRole("button", { name: "Sign up free" }).click();
	await expect(page).toHaveURL(/\/t\/[A-Z2-7]{26}$/);
	const passUrl = page.url();

	await page.getByRole("link", { name: "I'm in for the rave" }).click();
	await expect(page.locator("[data-from-pass]")).toHaveText("Your details are in from your Free Workout Pass. Add a Plus-One if you're bringing someone, then pay.");
	await expect(page.getByLabel("Full name", { exact: true })).toHaveValue("Rave Upgrader");
	await expect(page.getByLabel("Phone", { exact: true })).toHaveValue(who.phone);
	await expect(page.getByLabel("Email", { exact: true })).toHaveValue(who.email);

	await page.getByLabel(/I agree to the Terms and Privacy/).check();
	await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue("XXXX.DUMMY.TOKEN.XXXX", { timeout: 15_000 });
	await page.getByRole("button", { name: "Pay ₦50,929" }).click();
	await expect(page.getByRole("heading", { name: "Fake Paystack Checkout" })).toBeVisible();
	await page.getByRole("button", { name: "Pay", exact: true }).click();
	await expect(page).toHaveURL(/\/register\/done\?/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're in");

	await page.goto(passUrl);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Upgraded. You're in for the whole day.");
	await expect(page.getByRole("img", { name: "QR code for this Free Workout Pass" })).toHaveCount(0);
	await page.getByRole("link", { name: "Open my ticket" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your wristband is waiting at the gate");
	await expect(page.locator("article.ticket")).toContainText("Rave Upgrader");
});

test("the Free Workout Pass CSV is for Admins only", async ({ request }) => {
	const response = await request.get("/admin/sweat-passes.csv", { maxRedirects: 0 });
	expect(response.status()).toBe(303);
	expect(response.headers()["location"]).toBe("/signin");
});
