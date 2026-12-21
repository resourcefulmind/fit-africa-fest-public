# Fit Africa Fest: public site and ticketing

Status: confirmed 2026-10-16 · Mode: interactive

Event: Saturday 5 December 2026, Welcome Centre Hotels, 70 Airport Road, Orile Oshodi, Ikeja, Lagos (moved from Delta Continental on 28 October). Ticket sales open **1 November 2026**. All times are Lagos time (WAT, UTC+1).

## Problem

Fit Africa Fest needs to sell 200 Places at ₦50,000 per Guest, each with an optional named Plus-One and optional Accommodation, to buyers who range from people paying by card on their phones to traders who will only hand cash to someone they know. Last year's tool, Luma, cannot take naira, needs everyone's email and cannot name a Plus-One. Without a system of its own, the Organising Committee would be matching bank alerts to names by hand, losing track of cash collected by members, and checking a paper list at a crowded gate with poor signal. Fit Africa Fest also needs its own public home on the web: one that shows what the day is, where it is and who is behind it, carries neither gym's banner, and looks right when shared into WhatsApp groups, so a stranger trusts it enough to pay ₦50,000.

## Success criteria

Numbers marked *provisional* are measured in the launch drills named in the Test plan.

### Selling

- [x] From 1 November 2026, a Guest on a phone registers at `fitafricafest.com` with name, phone and email, an optional Plus-One (name and phone, email optional) and optional Accommodation, and pays through Paystack.
- [x] The Ticket, or both Tickets, show on screen as soon as payment is confirmed, and arrive by email (and WhatsApp once D9 is live) within 2 minutes (*provisional*: timed in the live payment drill).
- [x] No Ticket exists unless our server confirmed the payment with Paystack's verify API, or a named Rep recorded an Assisted Sale.
- [x] Places stop at 200 people; two buyers racing for the last Place cannot both get it (automated concurrency test).
- [x] Accommodation stops at the Room Block size and cannot be added or changed after the Room Cut-off.
- [x] The price cannot change once the first Registration is paid.
- [x] Online checkout is withdrawn before Online Takings would pass ₦8,000,000, and Admins see a warning from ₦6,500,000.

### Reps and money

- [x] A Rep completes an Assisted Sale on a phone in under 2 minutes (*provisional*: timed in the Rep drill) and sends the Ticket with one WhatsApp button.
- [x] Each Rep's balance equals their Assisted Sales minus their Handovers, and reads ₦0 after their final Handover.
- [x] Admins export the guest list and the room list as CSV.
- [x] Admins change names and Plus-Ones until the Change Deadline, and Accommodation until the Room Cut-off; the server refuses both after.
- [x] A Rep sees only their own sales; Door Staff see no money and change no Tickets.

### At the gate

- [x] Scanning a Ticket shows **Guest** or **Plus-One**, which sets the Wristband colour; a second scan of the same Ticket is refused.
- [x] Check-in works with the phone in airplane mode and syncs when signal returns (offline drill with two phones).
- [x] A Guest with no phone is found by name, or by the last four digits of their phone, and checked in.

### The site

- [x] `fitafricafest.com` serves Home (with countdown), Programme, Stay, Partners, FAQ, Terms and Privacy, Register and Your Ticket, with nothing from either gym's branding.
- [x] A link shared into WhatsApp shows a preview card with the Fit Africa Fest image, title and date.
- [x] Each public page reaches Largest Contentful Paint in under 2.5 seconds on a mid-range Android over mobile data, and has no serious accessibility violations (*provisional*: measured with `web-perf` and `better-accessibility` before launch).
- [x] An Admin edits Sponsors, the Programme and the FAQ and the public site shows the change within a minute, with no deploy.
- [x] A Partners enquiry is stored in Admin and emailed to Ada and Opeyemi.
- [x] A reply to the ticket WhatsApp number gets one automatic reply naming Opeyemi as the contact (number held in Admin settings).

### Data

- [x] Registration offers an unticked Mailing List box; a Plus-One can opt in only from their own Ticket page.
- Withdrawn on 7 December 2026 by ADR 0009: on 31 January 2027 every Guest and Plus-One not on the Mailing List is deleted, and totals survive. Everyone's details are kept instead.

## Non-goals

- The sponsor tracker, budget and action tracker; these stay in a spreadsheet.
- Luma, SMS, a WhatsApp inbox, and any payment gateway other than Paystack.
- Refunds through the site (refunds are made by hand: see Decisions > Changes and Design), ticket tiers, early-bird prices, more than one room type or night.
- Guest accounts, logins or self-service changes.
- The visual design: a separate `creative-director` pass. The build ships with plain, usable styling until its direction lands.
- Video and motion production; the site only provides the hero video slot.
- The hotel's own front desk; we hand it a room list.
- Native apps; everything runs in the phone's browser.
- Multi-event support; built for the 2026 edition.

## Terms

All terms are defined in `GLOSSARY.md`. The ones this spec leans on:

| Term | Meaning |
|---|---|
| Guest | The person who registers and pays. |
| Plus-One | The one companion a Guest may name, included in the Guest's price. |
| Ticket | One named person's right of entry, shown as a QR code. |
| Registration | A Guest signing up and paying; issues one or two Tickets. |
| Place | One of the 200 spots; a Guest and a Plus-One take one each. |
| Hold | Places, and a room if chosen, kept aside for 30 minutes while a Guest pays. |
| Assisted Sale | A Registration a Rep completes for a Guest who paid the Rep. |
| Handover | A Rep passing collected money to the finance lead, recorded by an Admin. |
| Online Takings | All money through Paystack, Tickets and Accommodation together. |
| Room Block / Room Cut-off | The rooms secured from the hotel / the last date to add or change Accommodation. |
| Change Deadline | 28 November 2026, last day for name and Plus-One changes. |
| Mailing List | People who each agreed to hear about future editions. |

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
|---|---|---|---|---|---|
| Ticketing platform | Our own system | Luma pays out only via Stripe, which does not serve Nigeria; it is also email-keyed and cannot name Plus-Ones | Luma free plus manual adds; Luma Plus API | user | 0001 |
| Ticket shape | One Full Day Ticket per person; Guest's ₦50,000 covers an optional Plus-One (one maximum), both full day | A festival, not a party with a workout bolted on; the Wristband colour separates them | Tiers; paid Plus-One | user | |
| Price | ₦50,000, no early bird, frozen after first paid Registration; a Promoter Code is a fixed discount off it (squad tickets to follow) | The committee announced ₦50,000 in the gym groups (changed from ₦60,000 on 28 October); nobody on the same code pays differently | ₦60,000; unfreezing the price | user | 0006 |
| Capacity | 200 Places counting people | Catering, venue and drinks scale with bodies | 200 Registrations | user | |
| Payment gateway | Paystack Checkout (card, transfer, USSD, OPay) at 1.5% + ₦100 capped ₦2,000 | Confirms itself, defeats fake transfer alerts, familiar in Lagos; cheaper gateways saved at most about ₦70,000 | Squad, Monnify, Flutterwave, OPay, Bachs; manual transfers | user | 0003 |
| Paystack account | Starter Business in the finance lead's name, upgrade later | Live in about a day without a corporate bank account; same account upgrades to Registered | Member's business; wait for corporate account | user | 0003 |
| Paystack limit | Warn at ₦6.5m Online Takings; withdraw online checkout before ₦8m; Assisted Sales continue | Starter accounts stop at ₦8m | Let Paystack fail mid-checkout | agent | 0003 |
| Paystack fee | Paid by the Guest online, on top of the price: 1.5% + ₦100, capped at ₦2,000, plus 7.5% VAT, grossed up to whole naira so the committee receives the full price; shown on Register before paying; Assisted Sales add nothing | The committee keeps the announced ₦50,000; a fee at checkout is familiar to Guests | Absorbed into the price | user | |
| Payment truth | Ticket issued only after server verifies amount, currency, reference and status with Paystack's verify API, idempotently | Stops tampered pages and replayed webhooks from minting Tickets | Trusting redirect or unverified webhook | user | |
| Hold | Places (and room) held 30 minutes; one atomic SQL statement checks capacity | Prevents overselling the last Place | Count at payment time only | user | |
| Late payment | Payment confirmed after Hold expiry: issue Tickets if Places remain, otherwise flag "Needs refund" for Admin | Rare; refunding by hand is cheaper than building around it | Auto-refund through API | user | |
| Manual sales | Assisted Sales by named Reps, marked paid on the spot; Rep owes the money until a Handover | Shop-floor sales cannot wait for a treasurer; per-Rep balances trace every naira | Treasurer confirmation; shared login | user | |
| Assisted Sale money | Rep's responsibility whatever the method; payment straight to Bimpe is credited as a Handover | One rule keeps balances adding up | Third money category | user | |
| Guest identity | Name and phone required; email required online, optional in Assisted Sales | Phone is how we deliver and find people; email would shut out traders | Email required everywhere | user | |
| Ticket delivery | On screen at confirmation, email (Resend), WhatsApp Cloud API utility template, Rep WhatsApp share button; no SMS | Cheap and read; SMS needs a CAC-backed transactional sender ID and 2 to 4 weeks | SMS; Rep-only delivery | user | |
| Email provider | Resend free (100 a day, 3,000 a month) from `tickets@fitafricafest.com`; overflow sent after midnight UTC | Free; the on-screen Ticket makes a late email a backup | Brevo (branding); Cloudflare Email Sending (paid plan) | user | |
| WhatsApp cost | About $2.70 for 400 messages on a committee card; launch does not wait for Meta approval | Where Lagos reads messages; backlog sends once approved | Email only | user | |
| WhatsApp replies | One automatic reply naming Opeyemi; no inbox | An inbox is a product of its own | Shared inbox | user | |
| Lost Tickets | Permanent, forwardable link; Rep or Admin resends; no Guest login | Login friction would exclude the people Dayo flagged; Check-in counts each Ticket once | Guest lookup or login | user | |
| Changes | Names and Plus-Ones changeable by Admin until 28 November; Accommodation until Room Cut-off; the site says nothing about refunds, and a Guest who asks is refunded by hand (the Organising Committee dropped "no refunds" on 22 October 2026) | People sell their place; self-service is not worth it for 200 | Self-service screen | user | |
| Accommodation | Committee-sold block at Welcome Centre, night of 5 December, one room type, max one per Registration, Ticket required, addable later by Paystack link or Assisted Sale | Assisted Sale Guests cannot book a hotel online; one option keeps the form simple | Guests book direct with a group code | user | |
| Roles | Admin (Opeyemi, Bimpe), Rep, Door Staff | Gate staff never see money; Reps see only their own sales | One staff role | user | |
| Staff sign-in | Email magic link, allowlisted by Admin, no passwords | Free, nothing to forget, no dependency on Meta | WhatsApp OTP | user | |
| Check-in | Installable web app caching the guest list; QR holds a random code; offline Check-ins sync later; first Check-in wins | The venue's signal is unreliable; the cached list also serves name search | Signed QR codes | user | 0002 |
| Door data on phones | Cache name, Ticket code, Guest or Plus-One, phone's last 4 digits only | A lost Door phone leaks no full phone numbers | Full records | agent | |
| Check-ins per day | One Check-in to The Sweat and one to The Rave per Ticket, chosen by the phone's Lagos time (The Sweat from 05:00 to 11:00, The Rave otherwise); a Sweat Pass checks in to The Sweat only | Every gate screen is a plain yes or no, nobody wears one band for 22 hours, and the committee counts each half of the day; a Guest could hand their QR to a friend for the night, still one person per Ticket | One Check-in for the whole day, the band carrying people back in at night | user | |
| Door screen colours | The Sweat: white for everyone, the workout band; The Rave: the Wristband colours; red for every refusal | One workout band in the morning, food and drinks at night by Guest and Plus-One bands | A colour per person in the morning | user | |
| Door Staff and Admins | Check-in counts per half of the day on the Admin dashboard; an Admin Door page lists conflicts with both times and both Door Staff | Conflicts are rare and need a person to look | Conflicts in the audit log only | user | |
| Under 18 at the Door | A child's Sweat Pass shows "Under 18" under the name; the Door list caches only that yes or no | The 6am medical checks need to know | Nothing shown | user | |
| Cancelled Tickets at the Door | Kept on the Door list and shown red "Cancelled" | Staff can say why, not argue over "not on the list" | Left off the list | agent | |
| Host and framework | Astro on Cloudflare Workers Free; D1; domain at Cloudflare | Committee will not pay for hosting; Vercel Hobby forbids taking payments; Next.js via OpenNext risks the 10 ms CPU limit | Vercel Pro with Next.js | user | 0004 |
| Database | Cloudflare D1 | Free, serialised writes make the atomic Hold safe | Postgres elsewhere | user | |
| Content editing | Admin forms for Sponsors, Programme, FAQ, stored in D1 | Three short lists; a CMS adds a login and a service | Headless CMS | user | |
| Public page rendering | Astro server-rendered pages cached at the edge for 60 seconds; static assets prerendered | Admin content edits must appear within a minute without a deploy | Full static build with deploy hooks | agent | |
| Media | Sponsor logos in Workers KV; gallery and hero video shipped as static assets (25 MB per file) | Free with no card on file; R2's card requirement unconfirmed | R2 | user | |
| QR rendering | Generated in the browser on the Ticket page; email carries the Ticket link and an inline QR image generated at send time | Keeps request CPU low on the free plan | Server-side QR on every page view | agent | |
| Partner enquiries | Stored in Admin and sent via Cloudflare Email Routing to Ada's and Opeyemi's verified addresses | Free, nothing lost if an email is missed | Separate form service | user | |
| Bot protection | Cloudflare Turnstile on Register and Partners forms | Free; stops scripted Holds that would fake a Sold Out | No protection | agent | |
| Site pages | Home with countdown, Programme, Stay, Partners, FAQ, Terms and Privacy, Register, Your Ticket; Gallery if clean photos exist | Each page is a link worth sharing on its own | Single page | user | |
| Copy | Drafted with `better-writing`, edited by Opeyemi; facts from the committee | Fast to draft, Opeyemi knows the crowd | Committee writes | user | |
| Mailing List and retention | Unticked opt-in for Guests (and Rep-asked in Assisted Sales); Plus-Ones opt in on their own Ticket page; everyone's details kept after the festival, and only the Mailing List hears about future editions (was: everyone else deleted 31 January 2027) | NDPA 2023 consent; a list of people glad to hear from you | Delete everyone not on the Mailing List | user | ADR 0009 |
| Code and deploys | Private GitHub repo on Opeyemi's account; Workers Builds deploy on merge to `main`, previews per branch | Keeps keys and committee data private; fixes ship in minutes | Manual deploys | user | |
| Wristband colours | At The Rave, neon `#E6FF3A` for Guests and electric blue `#1F2CFF` for Plus-Ones; at The Sweat, one workout band for everyone | The two colours of the design system (`DESIGN.md`), so the Ticket, the Door screen and the Wristband all match; no food or drinks in the morning, so no need to tell people apart then | A third colour for Sweat Pass holders | user | |
| Workout band colour | White, printed in ink | The morning is black and white on the site, white is never mistaken for a Rave band, and the Door already shows white; no colour is agreed worldwide for fitness | Red and white, which reads as first aid at events and is the Door's refusal colour | agent | |
| Wristband design | Each band is a strip of Tickets: the mark at the band's full height, the band's half of the brand line (WORKOUT BY DAY on the workout band, SWEAT BY DAY until 5 November 2026; RAVE BY NIGHT on both Rave bands) and a stub naming the band, over an engraved ground of fine waves like a printed ticket's; fabric, 15 by 350mm, dye-sublimated with a locking slider, first; Tyvek, 25.4 by 254mm, one ink on coloured stock, if fabric cannot be made in time (`scripts/wristbands.mjs`, `brand/wristbands/`) | A Ticket holder ends the day with two bands on one wrist that read "Sweat by day. Rave by night.", which is the photo people post; fabric is kept as a keepsake and its slider cannot be undone, so a band cannot be passed on | One logo repeated on a plain strip; Tyvek only | agent | |
| Analytics | Cloudflare Web Analytics | Free, cookieless, no consent banner needed | None | agent | |

## Design

### Shape

One Astro project on Cloudflare Workers. Public pages are server-rendered and cached for 60 seconds; everything under `/admin`, `/rep`, `/door` and `/api` is uncached and role-checked on the server for every request. The interactive pieces (Register form, Ticket page, Admin lists, Rep sale form, Door scanner) are small scripts in Astro components, with no UI framework. Bindings: `DB` (D1), `MEDIA` (KV), `SEND_EMAIL` (Email Routing to verified addresses), secrets for Paystack, Resend, Meta and session signing. Five or fewer Cron Triggers (free plan limit): every minute (expire Holds, drain the message outbox), and daily (Resend quota reset bookkeeping).

### Data (D1)

- `settings`: price (kobo), capacity (200), Room Block size, room price, Room Cut-off, Change Deadline, sales open time, price frozen flag.
- `registrations`: id, status (`held`, `paid`, `expired`, `needs_refund`), channel (`online`, `assisted`), Rep id, Guest fields, has Plus-One, has room, amount due, Paystack reference, hold expiry, Mailing List consent with timestamp and source.
- `tickets`: id, registration id, kind (`guest`, `plus_one`), name, phone, email, code (128-bit random, base32), Mailing List consent (Plus-One's own).
- `payments`: Paystack reference, amount, channel, verified at, raw verify response; unique on reference.
- `staff`: email, name, role, active. `sessions`: hashed token, staff id, expiry.
- `handovers`: Rep id, amount, note, recorded by Admin id, time.
- `checkins`: half of the day, code (a Ticket's or a Sweat Pass's), scanned at, device id, Door Staff, synced at; unique on half and code, the earliest kept; any other phone's Check-in of the same half and code kept in `checkin_conflicts`.
- `sponsors`, `programme_items`, `faqs`, `partner_enquiries`.
- `outbox`: channel (`email`, `whatsapp`), ticket id or staff id, template, status, attempts, send after.
- `audit_log`: who changed which Ticket, Registration or setting, and when.

Places taken = people on `paid` Registrations + people on `held` Registrations whose hold has not expired.

### Registration and Holds

1. Register form (Turnstile-checked) posts Guest, optional Plus-One, optional room, Mailing List box.
2. Server inserts the Registration as `held` in one statement that succeeds only if Places taken + requested ≤ capacity (and rooms taken + requested ≤ Room Block when a room is chosen). Failure returns Sold Out or Rooms Sold Out with nothing written.
3. Server initialises a Paystack transaction (amount in kobo, reference = Registration id, Guest email or a generated placeholder Paystack accepts, metadata with Registration id) and redirects to Paystack Checkout.
4. Online checkout is not offered when Online Takings plus this amount would exceed ₦8,000,000; the page says to contact a Rep.
5. The minute cron marks unpaid Holds past 30 minutes `expired`, freeing their Places.

### Payment confirmation

- Webhook `POST /api/paystack/webhook`: verify the `x-paystack-signature` HMAC-SHA512 over the raw body before parsing; on `charge.success`, call Paystack's verify-transaction API; accept only when status is success, currency NGN, amount equals the Registration's amount due, and the reference is not already in `payments`. Insert into `payments` and flip the Registration to `paid` in one batch, then create Tickets and queue messages. Re-deliveries are no-ops.
- Callback page `/register/done?ref=` polls our server (never Paystack directly) until `paid`, then shows the Ticket or Tickets.
- Paid after `expired`: if Places remain, proceed as normal; otherwise mark `needs_refund` and list it for Admins.
- Room added later: an Admin or Rep generates a Paystack payment for the room price tied to the existing Registration; the same verification path applies.

### Tickets and delivery

- Ticket page `/t/<code>` shows name, Guest or Plus-One, the QR (encoding the page URL), Accommodation if booked, and, for a Plus-One, the Mailing List opt-in.
- A Guest's confirmation shows both Tickets; the Plus-One's Ticket is also sent to the Plus-One.
- Outbox drains every minute: email via Resend until 100 sent that UTC day, then defers to after midnight; WhatsApp via the Cloud API utility templates `ticket_ready` (Guest) and `plus_one_ticket_ready` (Plus-One, naming the Guest) with a link button once Meta's keys exist, at most 240 in 24 hours, holding every waiting message an hour while Meta cannot send, and sending the backlog on approval (docs/whatsapp.md). A swapped person or a new number gets a fresh message; a cancelled Registration's are dropped; delivery receipts show on the sale page.
- Rep and Admin screens have "Send on WhatsApp" (`https://wa.me/<number>?text=<ticket link>`) and "Resend" actions.
- Inbound WhatsApp webhook (signed with the app secret) replies once per number with the help contact set in Admin settings, or the help email until it is set.

### Reps, Admins and money

- Assisted Sale form: same fields and the same atomic Place and room check, no Hold; records the Rep, payment note (cash or transfer) and marks `paid` immediately. Mailing List box is ticked only if the person says yes aloud.
- Rep dashboard: their sales, amount owed (sum of their sales minus their Handovers), WhatsApp and resend buttons.
- Admin: settings (price locks once frozen), staff allowlist, Handovers, name and Plus-One changes until the Change Deadline, room changes until Room Cut-off, Cancellation for a refund at any time (Tickets stop working, Places and room freed, an online payment joins the `needs_refund` list, an Assisted Sale stays in the Rep's balance), Online Takings against ₦8m with the ₦6.5m warning, `needs_refund` list, CSV exports (guest list; room list for the hotel), Sponsors, Programme, FAQ, Partner enquiries, audit log.
- Every deadline compares against Lagos time on the server.

### Door

- `/door` is an installable web app (manifest and service worker). With signal, it downloads the Door list into IndexedDB on open, every 5 minutes after, and again when a code is not on it: every Ticket of a paid or cancelled Registration and every Sweat Pass, each with name, code, kind (Guest, Plus-One or Sweat Pass), the phone's last 4 digits, whether it is a child's Sweat Pass, and whether it is cancelled or upgraded.
- The phone's Lagos time picks the half of the day: The Sweat from 05:00 to 11:00, The Rave otherwise (so 00:00 to 04:00 on 6 December is still The Rave). Each Ticket checks in at most once to each; a Sweat Pass only to The Sweat.
- Each download compares the phone's clock with the server's; more than 5 minutes off, the Door shows red until staff turn on automatic date and time.
- Scanning uses the camera (`BarcodeDetector` where available, the bundled `jsQR` otherwise), or Door Staff type the 8 characters printed under the QR. A first Check-in shows full screen what to hand over: at The Sweat, white with "Workout wristband" for everyone, and "Under 18" on a child's Sweat Pass; at The Rave, **Guest** in neon or **Plus-One** in blue with their Wristband. With signal, the phone first claims the Check-in from the server, so a Ticket already checked in at another gate is refused there and then; when the server does not answer within 2 seconds, or there is no signal, the phone decides alone and records the Check-in to send later. While it waits, the screen shows "Checking" and the phone takes no other scan or tap, so a second tap cannot show the same person as already checked in.
- Every refusal is red, with the name when known: **Already checked in** with the time, **Cancelled**, **Sweat Pass: morning workout only** at The Rave, and **Not on this phone's list**. An upgraded Sweat Pass shows **Upgraded: scan their Ticket**.
- Search by name (from the start of any word) or the last 4 digits of a phone, for Guests without a phone: up to 8 people, each with their kind, the last 4 digits and whether they are checked in, and a tap checks them in as a scan would.
- Local Check-ins sync whenever online; the server keeps the earliest per code and half of the day, and logs any other phone's as a conflict for Admins. Each list download also carries every Check-in the server keeps, so a phone that loses signal still refuses a Ticket admitted at another gate.
- The Admin dashboard shows the Check-ins to each half of the day, and Needs action lists conflicts; the Admin Door page lists each conflict with both times and both Door Staff, and opens the Door app (`/door`), where the scanner is.
- Signing out first sends the phone's Check-ins; with any still unsent, the phone stays signed in and says to get signal.
- Door sessions expire at 04:00 WAT on 6 December 2026, when the after party ends. The Door app deletes its list and Check-ins from the phone on sign-out, and once that time has passed.

### Public site

- The Sweat Pass, free entry to the morning workout only, is specified in `docs/specs/sweat-pass.md`.

- Home is one long scroll, in this order: the day-and-night hero with the band (countdown to the first Programme item on 5 December, price, Get your ticket); By day with a Programme preview; the film (the video slot, moved out of the first viewport to protect load time); By night with a Gallery strip if cleared photos exist; What ₦50,000 gets you, with its own Get your ticket; Stay; Partners with Sponsors' logos; the top five FAQ; and a final call with the countdown. Each section links to its full page.
- Get your ticket is always within reach: in the floating navigation on desktop, and in a floating bar on phones once the hero has scrolled away (hidden while another Get your ticket button is on screen).
- Liquid-glass treatment is limited to floating controls (navigation and the phone action bars), with a solid fallback where blur is unsupported or reduced transparency is set. Content, the band and Tickets stay solid.
- Programme, Stay (venue, directions, map link, Accommodation offer, early check-in once confirmed), Partners (support types, enquiry form), FAQ, Terms and Privacy (Change Deadline, data use, how long details are kept, Mailing List).
- Each page has its own Open Graph title, description and image for WhatsApp previews.
- Plain styling until the `creative-director` direction is agreed; then the design is applied across public pages, Register and Ticket.

### Data retention

Everything the deletion would have cleared is kept after the festival, for as long as the Organising Committee runs Fit Africa Fest or until the person asks for deletion (ADR 0009, 7 December 2026). Only the Mailing List is told about future editions. A request to see, correct or delete someone's details comes by email to the committee and is handled by hand.

Until 7 December 2026 this section described a one-off deletion at midnight in Lagos on 31 January 2027 that kept only totals and the Mailing List; it was built, drilled on staging, and removed before it ran.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| Two buyers take the last Place | Single-statement atomic Hold; concurrency test |
| Forged or replayed Paystack webhook mints Tickets | HMAC signature check, server-side verify API, unique payment reference |
| Paystack Starter limit stops payments mid-November | Online Takings warning at ₦6.5m, online checkout withdrawn before ₦8m, Assisted Sales continue, upgrade path in ADR 0003 |
| Bimpe's Paystack account not live by 1 November | Assisted Sales work from day one; online checkout switches on when keys arrive |
| Meta approval late | On-screen Ticket, email and Rep button cover delivery; outbox sends the WhatsApp backlog on approval |
| Resend's 100-a-day cap on launch day | On-screen Ticket; overflow sent after midnight |
| A route exceeds the free plan's 10 ms CPU | QR rendered in the browser, light server routes, CPU measured in staging; falling back to Workers Paid ($5) would need committee approval |
| Bots create Holds and fake a Sold Out | Turnstile on Register; Holds expire in 30 minutes |
| A Rep pockets cash | Per-Rep balance, Handovers recorded only by Admins, audit log |
| Screenshot of a Ticket forwarded | One Check-in per Ticket; name shown on scan |
| No signal at the gate | Offline Door app, drilled before the event |
| A Door phone is lost | Only last 4 phone digits cached; session expires end of 5 December |
| Late payment after Sold Out | `needs_refund` list; Bimpe refunds by hand |
| Ticket emails land in spam | SPF, DKIM and DMARC on `fitafricafest.com`; deliverability check to Gmail and Yahoo in the drill |
| Design direction late | Public pages ship with plain styling; selling never waits on design |
| Fifteen days to launch with one developer | Delivery order puts selling first; Door and WhatsApp land after launch; bus factor accepted |
| Personal data leaked after the event | Minimal fields, role-scoped access; deletion on request by email (ADR 0009) |

## Test plan

Greenfield: every test below is written first (`tdd`) and fails until its slice exists. Tests run on Workers with `@cloudflare/vitest-pool-workers` against a local D1; browser flows run in Playwright.

| Seam | What it proves | Fails on the old code |
|---|---|---|
| Hold statement | 200-person cap holds under concurrent requests for the last Place; Plus-One takes 2; expired Holds free Places | Yes |
| Room check | Room Block cap and Room Cut-off enforced on create and change | Yes |
| Paystack webhook | Bad signature rejected; amount, currency or status mismatch rejected; replay is a no-op; verify API outage retries | Yes |
| Late payment | Paid after expiry with Places left issues Tickets; with none left marks `needs_refund` | Yes |
| Takings limit | Warning from ₦6.5m; online checkout refused when it would pass ₦8m | Yes |
| Ticket issue | One or two Tickets with unique codes; outbox rows created | Yes |
| Outbox | Resend cap defers the 101st email; WhatsApp waits without approval and sends the backlog after | Yes |
| Price freeze | Price editable before the first paid Registration and refused after | Yes |
| Deadlines | Name change refused after 28 November 23:59 WAT; boundary tested in WAT | Yes |
| Roles | Rep cannot reach Admin routes or other Reps' sales; Door Staff cannot reach money or Ticket edits; unauthenticated requests rejected | Yes |
| Rep balance | Sales minus Handovers, including a Handover recorded for money paid to Bimpe | Yes |
| Door offline (Playwright, offline emulation) | Scan admits once, refuses a repeat, search by name and last 4 digits works, sync uploads, a two-device conflict is logged | Yes |
| Content | Sponsor, Programme and FAQ edits appear on the public page within 60 seconds | Yes |
| Retention | The minute job on and after 31 January 2027 still holds a Guest and a Free Workout Pass holder not on the Mailing List (ADR 0009; was: the deletion job) | Yes |

Real-environment checks:

- **Paystack test-mode drill on staging**: card, transfer and USSD Registrations, an abandoned checkout expiring, a forged webhook rejected.
- **Live payment drill on production before 1 November**: one real card and one real transfer at a temporary low price, Tickets received by email; then those Registrations are deleted and the price is set to ₦50,000 so the freeze starts clean.
- **Rep drill**: a committee member times an Assisted Sale on their own phone.
- **Offline gate drill**: two phones in airplane mode, ten Tickets, one forwarded screenshot, sync afterwards.
- **WhatsApp drill**: template delivery to MTN, Airtel, Glo and 9mobile numbers.
- **Deliverability**: ticket email to Gmail, Yahoo and Outlook inboxes.
- **Performance and accessibility**: `web-perf` on a mid-range Android profile and `better-accessibility` on every public page.

## Delivery

Milestones: **M1 launch 1 November** (slices 0 to 6), **M2 by 15 November** (7, 8), **M3 by 28 November** (9), retention job shipped in M3 and removed on 7 December 2026 (ADR 0009).

0. **Scaffold**: Astro on Workers, D1 migrations, KV, staging and production environments, GitHub repo with deploy on merge, Cloudflare Web Analytics. Blocked by: domain purchase, Cloudflare account, GitHub repo.
1. **Staff sign-in and roles**: magic links via Resend, Admin allowlist, role guards. Blocked by: Resend domain verification (SPF, DKIM, DMARC).
2. **Assisted Sale end to end**: Rep form, atomic Places, Tickets, Ticket page with QR, WhatsApp share button, Mailing List box, Rep balance. Demonstrable with no Paystack or Meta.
3. **Online Registration**: Register form with Turnstile, Holds, Paystack test mode, webhook verification, confirmation page, email delivery through the outbox, Takings limit. Blocked by: Paystack test keys (any account), then Bimpe's live keys.
4. **Accommodation**: Room Block, room price, Room Cut-off, room on online and Assisted Sales, later room payment link, room list export. Blocked by: hotel room price and block size (placeholders until then).
5. **Admin**: settings and price freeze, staff management, Handovers, changes with deadlines, exports, `needs_refund` list, audit log, Partner enquiries list.
6. **Public site**: Home with countdown, Programme, Stay, Partners with enquiry form and Email Routing, FAQ, Terms and Privacy, content forms, Open Graph cards, plain styling. Blocked by: copy facts (Programme times, venue details, FAQ answers). Then the live payment drill and launch.
7. **WhatsApp**: Cloud API utility template, outbox sending, backlog, auto-reply webhook. Blocked by: spare SIM, Meta business portfolio, card on Meta, template approval.
8. **Design pass**: apply the `creative-director` direction to public pages, Register and Ticket; Gallery if photos are cleared. Blocked by: agreed direction (target 24 October).
9. **Door**: installable offline check-in, scanner, search, sync, conflicts; retention cron. Then the offline gate drill.

## Open questions

- Room price, Room Block size and Room Cut-off date, and hotel early check-in: Ada and Dayo with Welcome Centre.
- Programme start time (the countdown target) and session times: Organising Committee. An end time earlier than its start is the next morning, so the after party reads 20:00 to 04:00, and the countdown, the calendar entry and Door sessions run to that end.
- Ada's email for Partner enquiries (both addresses live in Admin settings): Opeyemi.
- Who puts a card on the Meta account for WhatsApp: Organising Committee.
- Bimpe opens the Paystack Starter account and confirms whether VAT is charged on fees: Bimpe.
- Gallery photos cleared of old-gym branding, and who curates them: Opeyemi.
- Who refunds `needs_refund` payments, and how fast: Bimpe.
