# Deploying Fit Africa Fest

Two Workers, one repository:

| | Production | Staging |
|---|---|---|
| Worker | `fit-africa-fest` | `fit-africa-fest-staging` |
| URL | `https://fitafricafest.com` (custom domain) | `https://fit-africa-fest-staging.<subdomain>.workers.dev` |
| D1 (`DB`) | `fit-africa-fest` | `fit-africa-fest-staging` |
| KV (`MEDIA`) | `fit-africa-fest-media` | `fit-africa-fest-staging-media` |
| Built with | `npm run build` | `npm run build:staging` (`CLOUDFLARE_ENV=staging`) |
| Deploys | every merge to `main` | every merge to `main`; every other branch gets a preview URL |

Branch previews run on the staging Worker, so they read and write staging data, never production's.

The Astro adapter picks the Wrangler environment at **build** time from `CLOUDFLARE_ENV` and writes `dist/server/wrangler.json`; `wrangler deploy` and `wrangler versions upload` then follow that file and ignore `--env`. D1 commands do not follow it, so every D1 command below names `--config wrangler.jsonc` and, for staging, `--env staging`.

## Before the first deploy

- `fitafricafest.com` is an active zone in the Cloudflare account.
- The apex `fitafricafest.com` has no existing A, AAAA or CNAME record (the custom domain creates its own; an existing record makes the deploy fail).
- The account has a `workers.dev` subdomain (Workers & Pages > Overview shows it; the first visit asks you to pick one).

## One-time provisioning and first deploy

Run from the repository root on the branch that will be merged.

```sh
# 0. Authenticate (opens a browser) and confirm the account
npx wrangler login
npx wrangler whoami

# 1. Create both D1 databases and both KV namespaces, and write their ids into
#    wrangler.jsonc in place of the placeholders (idempotent; reuses existing ones)
npm run provision
npm run cf-typegen
git diff wrangler.jsonc        # four placeholder ids replaced with real ones
npm test && npm run check

# 2. Apply the migrations: staging first, then production
npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc --env staging
npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc

# 3. Deploy staging and check it
npm run build:staging
npx wrangler deploy
curl -s https://fit-africa-fest-staging.<subdomain>.workers.dev/api/health
# expect {"ok":true,"environment":"staging","d1":"ok","kv":"ok"}

# 4. Deploy production and check it (add the Web Analytics token if you have it)
PUBLIC_CF_BEACON_TOKEN=<token> npm run build
npx wrangler deploy
curl -s https://fitafricafest.com/api/health
# expect {"ok":true,"environment":"production","d1":"ok","kv":"ok"}

# 5. Commit the real ids (they are identifiers, not secrets)
git add wrangler.jsonc worker-configuration.d.ts
git commit -m "chore(deploy): record Cloudflare resource ids"
```

If you would rather not run `npm run provision`, these are the commands it runs; paste each id into `wrangler.jsonc` in place of the matching placeholder:

```sh
npx wrangler d1 create fit-africa-fest --location weur                 # replaces 00000000-0000-4000-8000-000000000001
npx wrangler d1 create fit-africa-fest-staging --location weur         # replaces 00000000-0000-4000-8000-000000000002
npx wrangler kv namespace create fit-africa-fest-media                 # replaces 00000000000040008000000000000001
npx wrangler kv namespace create fit-africa-fest-staging-media         # replaces 00000000000040008000000000000002
```

`weur` (Western Europe) is the D1 location hint nearest Lagos.

## Workers Builds (dashboard, once)

Connect each Worker to the GitHub repository `resourcefulmind/fit-africa-fest`: Workers & Pages > select the Worker > Settings > Build > Connect. Both Workers exist after the first deploy above.

### `fit-africa-fest` (production)

| Setting | Value |
|---|---|
| Git repository | `resourcefulmind/fit-africa-fest` |
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc && npx wrangler deploy` |
| Builds for non-production branches | Off |
| Build variables | `PUBLIC_CF_BEACON_TOKEN` = the Web Analytics token; `NODE_VERSION` = `24` |

### `fit-africa-fest-staging` (staging and branch previews)

| Setting | Value |
|---|---|
| Git repository | `resourcefulmind/fit-africa-fest` |
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm run build:staging` |
| Deploy command | `npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc --env staging && npx wrangler deploy` |
| Builds for non-production branches | On |
| Non-production branch deploy command | `npm run deploy:preview` |
| Build variables | `NODE_VERSION` = `24` (no beacon token, so staging and previews stay out of the visit counts) |

`npm run deploy:preview` uploads a version of the staging Worker without moving traffic and gives it a branch alias, for example `ticket/1-foundations` becomes `https://ticket-1-foundations-fit-africa-fest-staging.<subdomain>.workers.dev`.

A branch that adds a migration needs it applied to staging before its preview works: `npx wrangler d1 migrations apply DB --remote --config wrangler.jsonc --env staging`. Merging to `main` applies it to staging and production automatically.

## Public page cache

Home, Programme, Stay, Partners, FAQ and Terms render on the server and stay in the Workers Cache API for 60 seconds per data centre (`src/lib/edge-cache.ts`), so Admin edits to Sponsors, the Programme, the FAQ and the Stay text show within a minute with no deploy. The Partners form posts back to `/partners`; a POST is never cached. The Cache API does nothing on `workers.dev`, so staging and branch previews render every request; check caching on `fitafricafest.com`, where responses carry `X-Edge-Cache: HIT` or `MISS`.

## Starter content

`scripts/seed-content.sql` gives an empty FAQ twelve answers and an empty Programme three untimed items (Check-in, Group workouts, Poolside party, each labelled "Morning (TBC)" or "Evening (TBC)"). Each list is filled only while it is empty, so re-running it, or running it after Admins have started editing, changes nothing. No Sponsors.

Apply it to staging first, read the FAQ and Programme pages, then production:

```sh
npx wrangler d1 execute DB --remote --config wrangler.jsonc --env staging --file scripts/seed-content.sql
npx wrangler d1 execute DB --remote --config wrangler.jsonc --file scripts/seed-content.sql
npx wrangler d1 execute DB --remote --config wrangler.jsonc --command "SELECT (SELECT COUNT(*) FROM faqs) AS faqs, (SELECT COUNT(*) FROM programme_items) AS programme"
```

Locally, swap `--remote` for `--local`. The pages show the new entries within 60 seconds (the cache above); from then on Admins edit them at `/admin/faq` and `/admin/programme`, and once the Programme has real times the countdown targets the earliest one.

## Photos

Home's photographs are listed once in `src/lib/photos.ts` (`DAY`, `NIGHT`, `BY_NIGHT`, `FILM`) and served from `public/images/`; nothing is fetched from a photo library at runtime. The current set is free Unsplash stock (never Unsplash+), a stand-in until the committee supplies the edition night photos and the pre-launch workout shoot.

To swap in the committee's photos:

1. Put each original (cleared of old-gym branding, at least 4000px wide and 2600px tall: the widest files are the 3840px film poster and the 3400px night hero) in a folder that is not committed, for example `photos/` (add it to `.gitignore`), or upload it somewhere with a stable https URL.
2. In `src/lib/photos.ts`, set each photo's `source` to that path or URL, rewrite its `alt` to describe the scene (drop the "Stock photo" prefix only for photos actually taken at Fit Africa Fest), set `credit` to `null` (or to the photographer, if the committee wants them named), and change `PHOTO_DIR` to `/images/photos`.
3. Adjust each crop's `focus` if the subject sits elsewhere in the frame; the day photo stays `mono` and the night stays `colour` (DESIGN.md).
4. Run `npm run photos`, which empties `public/` + `PHOTO_DIR`, writes AVIF and WebP at every width, and prints each file's size (it stops with an error if an original is too small for a crop); then delete `public/images/stand-in/`.
5. Check Home at 390px and 1440px (the diagonal must show no seam), run `npm run test:e2e`, and commit `src/lib/photos.ts` with the new images.

The hero panels use `object-fit: cover`, so on a tall window the landscape desktop crops are drawn wider than the panel; each crop's `sizes` in `src/lib/photos.ts` says so (`max(60vw, …)`), and its `widths` run high enough that a 2x screen up to 1920 by 1400 and a 3x phone from 360 to 430 wide never get a file with fewer pixels than the screen shows. `test/e2e/photos.spec.ts` checks this at the corners of that range. If the hero CSS in `src/pages/index.astro` changes the panel sizes, change `HERO_PHONE` and `HERO_DESKTOP` in `src/lib/photos.ts` to match.

Files are AVIF at quality 62 and WebP at 80 (`scripts/photos.mjs`); at AVIF 50 and WebP 72 skin, hair and fabric went soft. Home on a 390px phone at 3x loads about 224 KiB of photos (the night hero, the LCP image, is 61 KiB); a 1440 by 900 desktop at 2x about 378 KiB.

Home shows no photo credits (the Unsplash License needs none); `credit` only records each photographer. When the film exists, it replaces the `FILM` poster in the film slot.

## Price freeze after the live payment drill

The first paid Registration sets `settings.price_frozen` in the same batch, and `/admin/settings` then refuses any new price. Nothing in the app unfreezes it. After the live payment drill on production, delete the drill's rows (in this order, for the foreign keys: `outbox` rows for its Tickets, `payments`, `payment_attempts`, `tickets`, `registrations`) and unfreeze the price by hand, then set ₦50,000 on `/admin/settings`:

```sh
npx wrangler d1 execute DB --remote --config wrangler.jsonc --command "UPDATE settings SET price_frozen = 0 WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM registrations WHERE status = 'paid')"
```

The `NOT EXISTS` guard leaves the price frozen if any paid Registration is still there.

## Cloudflare Web Analytics

1. Dashboard > Analytics & Logs > Web Analytics > Add a site.
2. Enter the hostname `fitafricafest.com` and select Done.
3. Open Manage site and set the setup to "Enable with JS Snippet installation", so Cloudflare does not also inject its own beacon and double-count visits.
4. Copy the `token` value from the snippet (`data-cf-beacon='{"token": "…"}'`).
5. Set it as the `PUBLIC_CF_BEACON_TOKEN` build variable on the `fit-africa-fest` Worker (table above) and redeploy (Deployments > Retry build, or merge anything to `main`).

The token is public by design (it ships in every page), so it lives in build settings rather than a secret; a build without it renders no beacon. Visits appear in the Web Analytics dashboard within a few minutes.

## Secrets and local values

Runtime secrets (Paystack, Resend and so on, from later tickets) are set per Worker: `npx wrangler secret put NAME` for production and `npx wrangler secret put NAME --env staging` for staging. Local values go in `.dev.vars`, which is gitignored. `npm run check` and `npm run cf-typegen` pass `--env-file /dev/null`, so a local `.dev.vars` never changes the committed `worker-configuration.d.ts`; secrets are typed by hand in `src/env.d.ts`.

| Secret | Needed for | Value |
|---|---|---|
| `BOOTSTRAP_ADMIN_EMAILS` | The first Admins (Opeyemi and Bimpe) | Comma-separated email addresses. Each becomes an Admin the first time it asks for a sign-in link at `/signin`, unless it is already on the staff list. After that, Admins manage staff at `/admin/staff`; a bootstrap address an Admin removes stays removed. |
| `RESEND_API_KEY` | Sending sign-in links and Ticket emails | A Resend API key with sending access to `fitafricafest.com`. Without it, emails are written to the Worker log instead of sent. |
| `PAYSTACK_SECRET_KEY` | Online Registration: Paystack Checkout, the verify API and the webhook signature | `sk_test_…` on staging, `sk_live_…` on production (see Paystack below). Without it, `/register` says online payment is not open and to contact a Rep; Assisted Sales carry on. |
| `TURNSTILE_SECRET_KEY` | The Partners enquiry form and Register | The secret of the Turnstile widget (see Turnstile below). Production gets the real widget's secret; staging gets Cloudflare's always-pass test secret `1x0000000000000000000000000000000AA`, to match the test site key in `wrangler.jsonc`. Without it, the form refuses every enquiry. |
| `WHATSAPP_TOKEN` | Sending Ticket messages and the automatic reply | The permanent System User token from Meta (docs/whatsapp.md). With `WHATSAPP_PHONE_NUMBER_ID`, it turns sending on; without either, WhatsApp messages wait in the outbox, backlog included. |
| `WHATSAPP_PHONE_NUMBER_ID` | The same | The ticket number's id from the Meta app's WhatsApp > API Setup page, not the phone number. Staging gets Meta's test number's id. |
| `WHATSAPP_APP_SECRET` | The WhatsApp webhook's signature | The Meta app's secret (App settings > Basic). Without it, `/api/whatsapp/webhook` refuses every event. |
| `WHATSAPP_VERIFY_TOKEN` | Subscribing the WhatsApp webhook | Any long random string of our own, entered again in the Meta app when subscribing the webhook. |

`SITE_URL` is a plain variable in `wrangler.jsonc`: `https://fitafricafest.com` in production, empty in staging (links then use the staging or preview URL they were requested from).

### Local sign-in

```sh
printf '%s\n' 'BOOTSTRAP_ADMIN_EMAILS=you@example.test' \
  'TURNSTILE_SITE_KEY=1x00000000000000000000AA' \
  'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA' > .dev.vars
npm run dev
```

The two Turnstile lines are Cloudflare's always-pass test keys, so the Partners form works on `localhost`. Locally the `SEND_EMAIL` binding sends nothing: each message is written to an `.eml` file under `.wrangler/tmp/email/` and its path is logged.

Open `/signin`, enter that address, and copy the sign-in link from the `astro dev` output (no email is sent without `RESEND_API_KEY`). `astro preview` reads `dist/server/.dev.vars`, the copy `astro build` makes, so rebuild after editing `.dev.vars`; `npm run test:e2e` overwrites that copy with its own test values.

### Resend domain (before sign-in emails work in production)

1. Create the Resend account and add the domain `fitafricafest.com` (Domains > Add domain).
2. Add the records Resend shows in Cloudflare DNS, or use its "Sign in to Cloudflare" button: MX and TXT (SPF) on `send`, TXT (DKIM) on `resend._domainkey`, all **DNS only**, not proxied.
3. Add `_dmarc` as TXT `v=DMARC1; p=none; rua=mailto:<a mailbox you read>;`.
4. Wait for Resend to show the domain Verified; leave open and click tracking off (tracking rewrites sign-in links).
5. Create an API key with sending access to that domain and set it on both Workers: `npx wrangler secret put RESEND_API_KEY` and `npx wrangler secret put RESEND_API_KEY --env staging`.
6. Ask for a sign-in link to a Gmail address and check "Show original" reports SPF, DKIM and DMARC as PASS.

Every email, sign-in links included, counts against Resend Free's 100 a day (UTC); the app counts its own sends in the `outbox` table and caps sign-in links at 30 a day so Ticket emails keep the rest.

## Paystack (online Registration)

`/register` holds the Places, opens Paystack Checkout and sends the Guest back to `/register/done`, which polls our server until the payment is verified. Tickets are issued only when our server's call to Paystack's verify API matches status `success`, `NGN`, the Registration's amount due and the reference (`src/lib/online/confirm.ts`). One secret, `PAYSTACK_SECRET_KEY`, does everything: it authenticates our calls and keys the webhook signature, so it must be the key of the same mode the dashboard's webhook is set for. No public key is needed.

Online checkout is off, and the page says to contact a Rep, while `PAYSTACK_SECRET_KEY` or the Turnstile keys are unset, before the sales opening time in `/admin/settings`, and when Sold Out.

Staging (test mode):

1. Paystack dashboard > Settings > API Keys & Webhooks, with **Test Mode** on.
2. Test Webhook URL: `https://fit-africa-fest-staging.<subdomain>.workers.dev/api/paystack/webhook`. Branch previews share the staging D1, so this one URL confirms their payments too.
3. Leave the Test Callback URL empty: each transaction sends its own (`<the page's origin>/register/done`).
4. `npx wrangler secret put PAYSTACK_SECRET_KEY --env staging` and paste the `sk_test_…` key.
5. Drill on staging: card `4084 0840 8408 4081` (CVV 408, any future expiry), a bank transfer and USSD in the Checkout simulator, an abandoned Checkout left for 30 minutes (its `/register/done` page then says the hold ended, and the Places count as free again, and within a minute the staging cron marks it `expired`), a room link made on a sale page ("Sell a room" > "Make a Paystack link") and paid more than 30 minutes later, to see whether Payment Session Timeout counts from when the link was made or from when the Guest opens it, and a forged webhook (`curl -X POST -H 'x-paystack-signature: 00' -d '{}' <webhook URL>` must answer 401).

Production (live mode, Bimpe's Starter account):

1. Same dashboard page with Test Mode off. Live Webhook URL: `https://fitafricafest.com/api/paystack/webhook`. Leave the Live Callback URL empty.
2. `npx wrangler secret put PAYSTACK_SECRET_KEY` and paste the `sk_live_…` key.
3. Settings > Preferences: leave every payment channel the committee wants (card, transfer, USSD, OPay) switched on there; the code never sends `channels`, so the dashboard decides. Set Payment Session Timeout to 30 minutes so Checkout ends with the Hold. A room link sent on WhatsApp is a Checkout too: if the staging drill shows the timeout counts from when the link was made, a Guest who opens it late sees Paystack's timeout page, and staff make a new link from the same screen.
4. Run the live payment drill, then "Price freeze after the live payment drill" below.

Each attempt gets its own reference, `ffa-<registration id>-<attempt>`, recorded in `payment_attempts`; the Registration id travels in metadata. A webhook Paystack cannot get a 200 for is retried (live: every 3 minutes, then hourly; test: hourly), and `/register/done` asks the verify API itself every 10 seconds while the Guest waits, so a verify outage does not strand a paid Guest. A payment confirmed after the Hold ended gets its Tickets if Places remain, and otherwise the Registration becomes `needs_refund` (`Paid after the Hold ended: needs refund` in `/admin/audit`) for Bimpe to refund by hand: it is listed in `/admin/refunds` with its reference, amount and the Guest's contact, along with any second payment for a Registration already paid and any room paid for by link after the last room went or the Room Cut-off passed, and an Admin marks each refunded with a note. `/admin` shows Online Takings against the Starter limit of ₦8,000,000 (warning from ₦6,500,000); online checkout closes on its own once one more ticket would pass it, and Assisted Sales carry on. A room link for a room added later is refused the same way when its room price would pass the limit; the room can still be recorded as paid to a Rep.

A Guest with no email (Assisted Sales) pays a room link under a placeholder address Paystack accepts, `<phone digits>@fitafricafest.com`, so Paystack's receipt for it goes nowhere unless an Email Routing rule catches that address.

## Turnstile (Partners form and Register)

The Partners form and Register check every submission with Cloudflare Turnstile on the server (`src/lib/turnstile.ts`) before storing an enquiry or holding a Place; one widget serves both. The site key is public and lives in `wrangler.jsonc` as the `TURNSTILE_SITE_KEY` variable; the secret is the `TURNSTILE_SECRET_KEY` secret.

1. Dashboard > Turnstile > Add widget. Name it `Fit Africa Fest`, mode Managed.
2. Hostnames: `fitafricafest.com` and `<subdomain>.workers.dev` (a hostname covers its subdomains, so branch previews are included). Free allows 10 per widget.
3. Copy the site key into `wrangler.jsonc`, top-level `vars.TURNSTILE_SITE_KEY` (it is empty until then, and the Partners page says the form "opens soon"). Run `npm run cf-typegen` and commit both files.
4. Set the secret on production: `npx wrangler secret put TURNSTILE_SECRET_KEY` and paste the widget's secret.
5. Staging keeps Cloudflare's always-pass test site key in `wrangler.jsonc`; give it the matching test secret: `npx wrangler secret put TURNSTILE_SECRET_KEY --env staging` and paste `1x0000000000000000000000000000000AA`. To test the real widget on staging instead, put the real site key under `env.staging.vars` and the real secret on staging.
6. On `fitafricafest.com`, send a Partners enquiry and check it appears in `/admin/partners`.

Under the real keys the server also checks the token's hostname is the one the form was posted to and its action is `partners` or `register`; under test keys Cloudflare answers with placeholders, so those two checks are skipped.

## Email Routing (Partner enquiries)

Each enquiry is stored in D1 first, then emailed from `partners@fitafricafest.com` through the `SEND_EMAIL` binding to the addresses Admins keep in `/admin/partners`. Replies go straight to the person who enquired (Reply-To). An email that fails leaves the enquiry listed with "Email failed" and an "Email again" button.

The binding is in `wrangler.jsonc` for both environments, with no address allowlist, so Admins can change the addresses without a deploy:

```jsonc
"send_email": [{ "name": "SEND_EMAIL" }]
```

Cloudflare sends only to destination addresses verified in Email Routing, which is free on Workers Free. Steps, once:

1. Dashboard > `fitafricafest.com` > Email > Email Routing > Get started. It adds MX and SPF records on the apex and a DKIM record on `cf2024-1._domainkey`. These do not clash with Resend's records on `send.` and `resend._domainkey`, and the one `_dmarc` record serves both. It does rule out any other mailbox provider on `@fitafricafest.com`.
2. Email Routing > Destination addresses > Add: Ada's address and Opeyemi's. Each person clicks the verification link Cloudflare emails them. An address must show Verified before the Worker can send to it.
3. Required by Terms and Privacy: Routing rules > Create address `hello@fitafricafest.com`, action Send to an email, destination Opeyemi (Terms and Privacy send questions, changes and data requests there). Add `tickets@fitafricafest.com` the same way, so replies to Ticket emails reach a person too.
4. Sign in as an Admin, open `/admin/partners`, enter the same verified addresses (one per line) and save.
5. Send an enquiry from `/partners`. `/admin/partners` shows it as "Emailed" when Cloudflare accepted both messages, or "Email failed" with Cloudflare's code (`E_RECIPIENT_NOT_ALLOWED` means the address is not verified yet).

The Email Routing summary lists Worker sends as "dropped" even when they were delivered; check the inbox, not that count. Staging and branch previews send through the same account, so leave staging's address list empty unless you are testing it.

## Minute cron (Holds, Ticket emails and WhatsApp)

Production has one Cron Trigger, `* * * * *` (`wrangler.jsonc`), which runs `runMinuteJobs` in `src/server/cron.ts`: it marks unpaid Holds past 30 minutes `expired` (logged as `Hold expired unpaid`), sends one queued Ticket email a run, holds the rest until after midnight UTC once 100 emails have gone that day, retries failures, sends up to five WhatsApp messages once Meta's keys are set (docs/whatsapp.md), and deletes expired sessions and sign-in links. Staging runs the same job, so WhatsApp can be tried there with Meta's test number; the account uses 2 of its 5 crons, and staging's empty `SITE_URL` leaves Ticket emails waiting there.

- Locally, with `npm run dev` or `astro preview` running: `curl "http://localhost:4321/cdn-cgi/local/scheduled?cron=*+*+*+*+*"` (use the preview's port); the email appears in the server output while `RESEND_API_KEY` is unset.
- After the first production deploy, check the `fit-africa-fest` Worker's settings list the Cron Trigger, then send yourself a Ticket by an Assisted Sale with your own address.
- Check the cron's CPU in Workers Logs (Observability): filter on the `scheduled` trigger and read `CPU time` for runs that sent an email. The Free limit is 10 ms per run; building one Ticket email measured about 7 ms of CPU on a cold start in Node (the same V8), 0.3 ms once warm, which is why a run sends only one. If runs show `exceededCpu`, the email is retried and, from its third attempt, goes without the QR image.

## Personal data after the festival

Everyone's details are kept (ADR 0009); nothing deletes them on a date. A request by email to see, correct or delete someone's details is handled by hand.
