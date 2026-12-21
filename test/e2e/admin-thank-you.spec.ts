import { expect, test } from "@playwright/test";
import { signInAsDoorStaff } from "./door-seed";
import { blockBeacon } from "./staff-session";

// Thank-you Emails (docs/specs/thank-you-emails.md): an Admin reads the list and
// sends the test batch before sending to everyone. Runs with the Door specs
// (playwright.config.ts), which sign staff in straight through the local D1.
// Nothing here presses Send to everyone: that writes a row per address for good.

test("an Admin sees who gets which Thank-you Email, and cannot send without a Google Drive link", async ({ browser }, testInfo) => {
	const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
	await signInAsDoorStaff(context, String(testInfo.project.use.baseURL), "Thanks Admin", "admin");
	const page = await context.newPage();
	await blockBeacon(page);

	await page.goto("/admin/thank-you");
	await expect(page.getByRole("heading", { name: "Thank-you Emails", level: 1 })).toBeVisible();
	await expect(page.getByRole("table", { name: "Who gets which email" })).toBeVisible();

	await page.getByLabel("Google Drive link to the photos and videos").fill("https://example.test/photos");
	await page.getByRole("button", { name: "Send the test batch" }).click();

	await expect(page.getByRole("alert")).toContainText("It starts with https://drive.google.com/.");
	await context.close();
});

for (const role of ["rep", "door"] as const) {
	test(`${role === "rep" ? "a Rep" : "Door Staff"} cannot open or post to the Thank-you Emails page`, async ({ browser }, testInfo) => {
		const context = await browser.newContext({ ...testInfo.project.use, baseURL: testInfo.project.use.baseURL });
		await signInAsDoorStaff(context, String(testInfo.project.use.baseURL), `Thanks ${role}`, role);
		const page = await context.newPage();
		await blockBeacon(page);

		const opened = await page.goto("/admin/thank-you");
		expect(opened?.status()).toBe(403);

		const posted = await page.request.post("/admin/thank-you", {
			form: { driveLink: "https://drive.google.com/drive/folders/x", action: "send", confirmed: "yes" },
			headers: { origin: new URL(String(testInfo.project.use.baseURL)).origin },
		});
		expect(posted.status()).toBe(403);
		await context.close();
	});
}
