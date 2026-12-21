import { defineConfig, devices } from "@playwright/test";
import { e2eDeadline } from "./test/e2e/e2e-dates";
import { BOOTSTRAP_ADMINS, SERVER_LOG } from "./test/e2e/server-log";

const port = Number(process.env.E2E_PORT ?? 4410);
const AFTER_SALES = /takings\.spec\.ts$/;
// Door specs, and the Admin Squads and People specs, write their people straight to the
// local D1, which would lock it under another spec's request, so they run on
// their own after the others.
const DOOR = /(door(-sync)?|admin-squads|admin-people|admin-committee|admin-thank-you)\.spec\.ts$/;
const DOOR_CAMERA = /door-camera\.spec\.ts$/;
// The settings spec changes the shared Change Deadline and room settings, which
// other specs read (Terms, Stay), so it runs alone once phone and desktop finish.
const SETTINGS = /admin-settings\.spec\.ts$/;
// Switches Squads on, which changes /squad and Register for every other spec, so it runs on its own.
const SQUADS = /squad\.spec\.ts$/;

// Local D1 only, before each run: clears sign-in links, sessions and the email
// outbox (so the sign-in rate limits and the daily email count start at 0), the
// sales and Handovers (so earlier runs never use up the Places), the content
// tables (so content specs start from the empty states) and the settings row
// back to its migrated values (unfrozen price, open Change Deadline, rooms not
// offered, Squads off), in case a run stopped partway through a settings spec. Sales open on 1 October 2026
// here rather than the migrated 1 November, so online Registration is open. The Change Deadline and the
// end of Squad sales are 30 days out from the run (`e2eDeadline`), so a date passing never fails a test.
const resetAuth =
	`wrangler d1 execute DB --local --config wrangler.jsonc --command "DELETE FROM sessions; DELETE FROM login_tokens; DELETE FROM outbox; DELETE FROM checkin_conflicts; DELETE FROM checkins; DELETE FROM sweat_passes; DELETE FROM payments; DELETE FROM payment_attempts; DELETE FROM tickets; DELETE FROM registrations; DELETE FROM committee_issues; DELETE FROM squads; DELETE FROM promoters; DELETE FROM handovers; DELETE FROM sponsors; DELETE FROM programme_items; DELETE FROM faqs; DELETE FROM partner_enquiries; UPDATE settings SET price_kobo = 5000000, capacity = 200, change_deadline_at = ${e2eDeadline()}, sales_open_at = 1790809200000, price_frozen = 0, squad_price_kobo = 20000000, squads_on = 0, squads_end_at = ${e2eDeadline()}, squad_price_frozen = 0, room_price_kobo = NULL, room_block = NULL, room_cutoff_at = NULL WHERE id = 1; UPDATE site_settings SET enquiry_recipients = \'[]\', directions = NULL, early_checkin = NULL WHERE id = 1;"`;

// `astro build` copies the developer's own .dev.vars into dist/server, and
// `astro preview` reads secrets only from that copy. Overwrite it so tests
// always get the e2e bootstrap Admins and never a real Resend key. Turnstile
// gets Cloudflare's always-pass test pair (site key and secret), which works on
// localhost and answers with the dummy token. Paystack is the local fake in
// test/e2e/fake-paystack.mjs, sharing a made-up test secret with the Worker.
const fakePaystackPort = port + 1;
const fakePaystackSecret = "sk_test_e2e_fake_paystack";
const testSecrets = `printf '%s\\n' 'BOOTSTRAP_ADMIN_EMAILS=${BOOTSTRAP_ADMINS.join(",")}' 'RESEND_API_KEY=' 'TURNSTILE_SITE_KEY=1x00000000000000000000AA' 'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA' 'PAYSTACK_SECRET_KEY=${fakePaystackSecret}' 'PAYSTACK_API_BASE=http://127.0.0.1:${fakePaystackPort}' > dist/server/.dev.vars`;

// Builds the site with a test beacon token, applies the D1 migrations to the
// local database and serves the built Worker in workerd with `astro preview`.
// The server's output goes to SERVER_LOG, where tests read logged sign-in links.
export default defineConfig({
	testDir: "test/e2e",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? "github" : "list",
	use: {
		baseURL: `http://localhost:${port}`,
		trace: "retain-on-failure",
	},
	projects: [
		{ name: "phone", use: { ...devices["Pixel 7"] }, testIgnore: [AFTER_SALES, DOOR, DOOR_CAMERA, SETTINGS, SQUADS] },
		{ name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: [AFTER_SALES, DOOR, DOOR_CAMERA, SETTINGS, SQUADS] },
		{ name: "settings", use: { ...devices["Desktop Chrome"] }, testMatch: SETTINGS, dependencies: ["phone", "desktop"] },
		// One file at a time: rep-squad.spec.ts switches Squads on and off again, and squad.spec.ts reads the switch.
		{ name: "squads", use: { ...devices["Pixel 7"] }, testMatch: SQUADS, dependencies: ["settings"], workers: 1 },
		// The Door is a phone app. The camera spec starts its own browser with a
		// fake camera, so it is a project of its own, after the Door spec.
		{ name: "door", use: { ...devices["Pixel 7"] }, testMatch: DOOR, dependencies: ["squads"] },
		{ name: "door-camera", use: { ...devices["Pixel 7"] }, testMatch: DOOR_CAMERA, dependencies: ["door"] },
		// Takes Online Takings to the Paystack limit, which closes online
		// checkout for every other spec, so it runs once they have finished.
		{ name: "after-sales", use: { ...devices["Desktop Chrome"] }, testMatch: AFTER_SALES, dependencies: ["door-camera"] },
	],
	webServer: [
		{
			command: "node test/e2e/fake-paystack.mjs",
			env: {
				FAKE_PAYSTACK_PORT: String(fakePaystackPort),
				FAKE_PAYSTACK_SECRET: fakePaystackSecret,
				FAKE_PAYSTACK_SITE: `http://localhost:${port}`,
			},
			url: `http://127.0.0.1:${fakePaystackPort}/health`,
			reuseExistingServer: false,
			stdout: "pipe",
		},
		{
			command: [
				"npm run db:migrate:local",
				`npx ${resetAuth}`,
				// Public pages the previous run cached would otherwise outlive the reset above.
				"rm -rf .wrangler/state/v3/cache",
				"npm run build",
				testSecrets,
				`mkdir -p "$(dirname '${SERVER_LOG}')"`,
				`npx astro preview --port ${port} --ignore-lock > '${SERVER_LOG}' 2>&1`,
			].join(" && "),
			env: { PUBLIC_CF_BEACON_TOKEN: "e2e-beacon-token" },
			url: `http://localhost:${port}/`,
			// Never attach to a server some other checkout started on this port.
			reuseExistingServer: false,
			timeout: 180_000,
		},
	],
});
