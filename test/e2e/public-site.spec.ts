import { expect, test } from "@playwright/test";
import { blockBeacon } from "./staff-session";

test.beforeEach(async ({ page }) => blockBeacon(page));

/** Days from today in Lagos to 5 December 2026, worked out with the platform's own time zone data. */
function lagosDaysToGo(): number {
	const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
	return Math.round((Date.UTC(2026, 11, 5) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Every public page, each a link worth sharing on its own (spec: Decisions > Site pages). */
const PUBLIC_PAGES = ["/", "/programme", "/stay", "/partners", "/faq", "/terms"];

test("public pages are server-rendered for the edge to keep 60 seconds, and browsers revalidate", async ({ request }) => {
	for (const path of PUBLIC_PAGES) {
		const response = await request.get(path);

		expect(response.status(), path).toBe(200);
		expect(response.headers()["cache-control"], path).toBe("public, max-age=0, must-revalidate, s-maxage=60");
	}
});

test("the logo leads every public page and Register, named once, with its tab and home-screen icons for iPhone and Android", async ({ page, request }) => {
	for (const path of [...PUBLIC_PAGES, "/register"]) {
		await page.goto(path);

		const home = page.getByRole("link", { name: "Fit Africa Fest", exact: true }).first();
		await expect(home, path).toBeVisible();
		await expect(home.locator("svg.logo"), path).toHaveAttribute("aria-hidden", "true");
		await expect(page.locator('head link[rel="icon"]'), path).toHaveAttribute("href", "/favicon.svg");
		await expect(page.locator('head link[rel="apple-touch-icon"]'), path).toHaveAttribute("href", "/apple-touch-icon.png");
		await expect(page.locator('head link[rel="manifest"]'), path).toHaveAttribute("href", "/site.webmanifest");
	}
	for (const [icon, type] of [["/favicon.svg", "image/svg+xml"], ["/apple-touch-icon.png", "image/png"], ["/icon-512.png", "image/png"], ["/icon-maskable-512.png", "image/png"], ["/brand/email-logo.png", "image/png"]]) {
		const response = await request.get(icon);
		expect(response.status(), icon).toBe(200);
		expect(response.headers()["content-type"], icon).toContain(type);
	}
	const manifest = await (await request.get("/site.webmanifest")).json();
	expect(manifest.icons.map((i: { src: string }) => i.src)).toEqual(["/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"]);
});

test("the hero and band carry the day, the venue, the countdown, the free sign-up and the after party's price", async ({ page }) => {
	await page.goto("/");

	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workout by day. Rave by night.");
	const band = page.locator("[data-band]");
	await expect(band).toContainText("Welcome Centre");
	await expect(band).toContainText("05.12.26");
	await expect(page.locator("[data-countdown]").first()).toHaveText(new RegExp(`^${lagosDaysToGo()}\\s*DAYS TO GO$`, "i"));

	// Free first (the committee, 5 Nov 2026): the hero's button goes to the form just below it.
	const signUp = page.locator("[data-hero-free]").filter({ visible: true });
	await expect(signUp).toHaveText("Sign up free");
	await expect(signUp).toHaveAttribute("href", "#sign-up");
	await expect(signUp).toBeInViewport();
	const night = page.locator("[data-price]").filter({ visible: true });
	await expect(night).toHaveText("After party: ₦50,000 for you and a Plus-One");
	await expect(night).toHaveAttribute("href", "/register?for=rave#rave");

	const tickets = page.getByRole("link", { name: "Get a ticket" });
	expect(await tickets.count()).toBeGreaterThanOrEqual(3);
	for (const link of await tickets.all()) expect(await link.getAttribute("href")).toBe("/register?for=rave#rave");
	await expect(page.getByRole("link", { name: "Get your ticket" })).toHaveCount(0);
	await expect(page.getByRole("banner").getByRole("link", { name: /^Sign up/ })).toHaveAttribute("href", "/register?for=sweat#sweat");
});

test("Sign up free sits straight under the hero, with the after party second", async ({ page }) => {
	await page.goto("/");

	const section = page.locator("#sign-up");
	await expect(section.getByRole("heading", { level: 2 })).toHaveText("Sign up free for the Morning Workout");
	await expect(section).toContainText(
		"Saturday 5 December at Welcome Centre Hotels, Ikeja, Lagos. Accreditation from 6am, we move at 7, done by 11am. Anyone aged 13 and over.",
	);
	const form = section.locator("[data-home-sign-up]");
	await expect(form).toHaveAttribute("action", "/register?for=sweat");
	for (const label of ["Full name", "Phone", "Email"]) await expect(form.getByLabel(label, { exact: true })).toBeVisible();
	await expect(form.getByRole("button", { name: "Sign up free" })).toBeVisible();
	await expect(form).toContainText("Your Free Workout Pass shows on screen straight away, and comes to your WhatsApp and email.");
	await expect(section).toContainText("Staying for the after party? From 8pm till late, ₦50,000 for you and a Plus-One.");
	await expect(page.locator("#programme").getByText(/Only coming for the workout/)).toHaveCount(0);
});

test("Home runs in the approved order, each section linking to its own page", async ({ page }) => {
	await page.goto("/");

	const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
	expect(headings.map((h) => h.replace(/\s+/g, " ").trim())).toEqual([
		"Sign up free for the Morning Workout",
		"Programme",
		"The film",
		"The after party",
		"What ₦50,000 gets you",
		"Accommodation",
		"Partners",
		"Questions",
		expect.stringMatching(/^Sign up free\. \d+ days to go\.$/),
	]);
	await expect(page.getByRole("link", { name: "Full programme" })).toHaveAttribute("href", "/programme");
	const night = page.locator("#night");
	await expect(night).toContainText("A rave at Welcome Centre, Ikeja, with the friends you made at the Morning Workout. Our third year.");
	await expect(night.locator("[data-stamp]")).toHaveText(/Admit two · FAF-03\s*₦50,000\s*For you and a Plus-One/);
	await expect(page.getByRole("link", { name: "All questions" })).toHaveAttribute("href", "/faq");
	await expect(page.getByRole("link", { name: "Accommodation details" })).toHaveAttribute("href", "/stay");
	await expect(page.getByRole("link", { name: "Partner with us" })).toHaveAttribute("href", "/partners");
	await expect(page.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\//);
});

// Home and Partners hold forms that load Cloudflare Turnstile, and nothing else from outside (partners.spec.ts).
test("every request a public page makes stays on this site, apart from Turnstile for a form", async ({ page }) => {
	const site = new URL(test.info().project.use.baseURL!).origin;
	const foreign: string[] = [];
	let path = "";
	page.on("request", (request) => {
		const url = request.url();
		const turnstile = (path === "/" || path === "/partners") && url.startsWith("https://challenges.cloudflare.com/");
		if (new URL(url).origin !== site && !url.startsWith("https://static.cloudflareinsights.com/") && !turnstile && !url.startsWith("data:")) foreign.push(url);
	});

	for (path of PUBLIC_PAGES) {
		await page.goto(path);
		await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
		await page.waitForLoadState("networkidle");
	}

	expect(foreign).toEqual([]);
});

test("each public page has its own share card for WhatsApp", async ({ page, request }) => {
	const cards: Record<string, { title: string; description: string; image: string }> = {};
	for (const path of PUBLIC_PAGES) {
		await page.goto(path);
		const meta = (property: string) => page.locator(`meta[property="${property}"]`).getAttribute("content");
		cards[path] = { title: (await meta("og:title"))!, description: (await meta("og:description"))!, image: (await meta("og:image"))! };
		expect(cards[path].title, path).toMatch(/Fit Africa Fest/);
		expect(cards[path].description.length, path).toBeGreaterThan(40);
		expect(cards[path].image, path).toMatch(/^https:\/\/fitafricafest\.com\/og\/[a-z]+\.png$/);
		expect(await page.locator('meta[property="og:url"]').getAttribute("content")).toBe(new URL(path, "https://fitafricafest.com").toString());

		const image = await request.get(new URL(cards[path].image).pathname);
		expect(image.status(), path).toBe(200);
		expect(image.headers()["content-type"], path).toBe("image/png");
	}

	expect(new Set(Object.values(cards).map((c) => c.title)).size).toBe(PUBLIC_PAGES.length);
	expect(new Set(Object.values(cards).map((c) => c.description)).size).toBe(PUBLIC_PAGES.length);
	expect(new Set(Object.values(cards).map((c) => c.image)).size).toBe(PUBLIC_PAGES.length);
});

test("the phone sign-up bar appears once the hero and the sign-up form have scrolled away", async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== "phone", "the bar is phone only");
	await page.goto("/");
	const bar = page.locator("[data-sticky-cta]");

	await expect(bar).not.toBeInViewport();
	await page.evaluate(() => window.scrollTo(0, document.querySelector<HTMLElement>("#programme")!.offsetTop + 50));
	await expect(bar).toBeInViewport();
	await expect(bar.getByRole("link", { name: "Sign up free" })).toHaveAttribute("href", "#sign-up");
});

test("the phone menu opens without JavaScript and reaches every page, with Sign up always in reach", async ({ browser }, testInfo) => {
	test.skip(testInfo.project.name !== "phone", "the menu is phone only");
	const context = await browser.newContext({ ...testInfo.project.use, javaScriptEnabled: false });
	const page = await context.newPage();
	await blockBeacon(page);
	await page.goto("/");

	const signUp = page.getByRole("banner").getByRole("link", { name: "Sign up", exact: true });
	await expect(signUp).toBeVisible();
	await expect(signUp).toHaveAttribute("href", "/register?for=sweat#sweat");

	await page.locator("summary", { hasText: "Menu" }).click();
	const nav = page.getByRole("navigation", { name: "Main" });
	for (const [name, href] of [["Programme", "/programme"], ["Accommodation", "/stay"], ["Partners", "/partners"], ["FAQ", "/faq"]]) {
		await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
		await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
	}
	await context.close();
});

test("Add to calendar sits by the map on Home and Stay, opens without JavaScript, and offers Google Calendar and the calendar file", async ({
	browser,
	request,
}, testInfo) => {
	const context = await browser.newContext({ ...testInfo.project.use, javaScriptEnabled: false });
	const page = await context.newPage();
	await blockBeacon(page);
	for (const path of ["/", "/stay"]) {
		await page.goto(path);
		const google = page.getByRole("link", { name: "Google Calendar" });
		await expect(google, path).toBeHidden();

		await page.locator("summary", { hasText: "Add to calendar" }).click();
		await expect(google, path).toBeVisible();
		const href = new URL((await google.getAttribute("href"))!);
		expect(href.origin + href.pathname, path).toBe("https://calendar.google.com/calendar/render");
		expect(href.searchParams.get("text"), path).toBe("Fit Africa Fest");
		expect(href.searchParams.get("location"), path).toContain("Welcome Centre Hotels");
		await expect(page.getByRole("link", { name: "Apple Calendar or Outlook" }), path).toHaveAttribute("href", "/fit-africa-fest.ics");
	}
	await context.close();

	const ics = await request.get("/fit-africa-fest.ics");
	expect(ics.status()).toBe(200);
	expect(ics.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
	expect(ics.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate, s-maxage=60");
	const body = await ics.text();
	expect(body).toMatch(/^BEGIN:VCALENDAR\r\n/);
	expect(body).toContain("SUMMARY:Fit Africa Fest");
	expect(body).not.toContain("/t/");
});

test("a mistyped link lands on a branded page with the way back and the free sign-up call", async ({ page }) => {
	await blockBeacon(page);
	const response = await page.goto("/no-such-page");
	expect(response!.status()).toBe(404);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
	await expect(page.getByRole("main")).toContainText("We could not find that page. Check the link, or go to the home page.");
	await expect(page.getByRole("main").getByRole("link", { name: "Sign up free" })).toHaveAttribute("href", "/register?for=sweat#sweat");
});

test("every public page's footer links to Fit Africa Fest's Instagram and TikTok, and the Wristband codes' addresses open them", async ({ page, request }) => {
	await blockBeacon(page);
	for (const path of PUBLIC_PAGES) {
		await page.goto(path);
		const social = page.getByRole("list", { name: "Fit Africa Fest on social media" });
		await expect(social.getByRole("link", { name: "Instagram @fitnessfirsf1" }), path).toHaveAttribute("href", "https://www.instagram.com/fitnessfirsf1/");
		await expect(social.getByRole("link", { name: "TikTok @fitnessfestf1" }), path).toHaveAttribute("href", "https://www.tiktok.com/@fitnessfestf1");
	}

	for (const [path, profile] of [
		["/instagram", "https://www.instagram.com/fitnessfirsf1/"],
		["/tiktok", "https://www.tiktok.com/@fitnessfestf1"],
	]) {
		const response = await request.get(path, { maxRedirects: 0 });
		expect(response.status(), path).toBe(302);
		expect(response.headers()["location"], path).toBe(profile);
	}
});
