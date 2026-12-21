# Squads

Status: confirmed 2026-11-16 · Mode: interactive

Part of `docs/specs/fit-africa-fest.md`; terms are in `GLOSSARY.md`; the price rule is ADR 0006 and the Squad's shape is ADR 0007.
A proposal for the Organising Committee, settled with Opeyemi on 16 November 2026; nothing reaches Guests until an Admin switches Squads on.

## Problem

Groups of friends who would each pay ₦50,000 alone have no group price. The Organising Committee is being offered the Squad (five Guests for ₦200,000, no Plus-Ones) as the second way to pay less under the frozen price (ADR 0006, ADR 0007), but the site sells one Registration at a time, ties every Paystack payment to one Registration, and has no way to take five Guests in one checkout, mark them as one Squad, or stop selling Squads on 2 December.

## Success criteria

- [ ] An Admin sets the Squad price (₦200,000 by default) and switches Squads on, with no deploy; until then `/squad` says Squads are not on sale and Register offers no Squad.
- [ ] On "A Squad of 5", the Squad Lead gives the Squad's name, their own name, phone and email, and four members' names and phones (email optional), and pays ₦200,000 plus one Paystack fee of ₦2,150 in one checkout.
- [ ] Once paid, the Squad is five paid Registrations with five Guest Tickets; the Lead's confirmation shows all five, each with Send on WhatsApp, and every member who gave an email gets their Ticket by email.
- [ ] A Squad needs 5 free Places: with 4 left the Lead is told so, and two Squads racing for the last 5 Places cannot both get them.
- [ ] A Squad name already taken, in any case, is refused before anyone pays.
- [ ] After Wednesday 2 December 23:59 Lagos, or once switched off, no new Squad can be started; a Squad already started can still be paid within its 30 minutes.
- [ ] A late payment makes all five paid or all five Needs refund, never a mix.
- [ ] A Promoter Code cannot be used on a Squad.
- [ ] Each member's Ticket page and Ticket email name the Squad.
- [ ] The Admin guest list and CSV show each member's Squad; an Admin Squads list shows each Squad's name, Lead, members and status; an Admin can rename a Squad.
- [ ] An Admin cannot add a Plus-One to a Squad member, and name changes work until 28 November as for everyone.
- [ ] Cancelling one member puts their ₦40,000 Squad share on the Refunds list against the Squad's payment, and the other four Tickets keep working.
- [ ] The Squad price cannot change once the first Squad is paid.
- [ ] Slice 2: a Rep records a Squad as an Assisted Sale and their balance owes ₦200,000.
- [ ] On staging, a Squad is paid in Paystack test mode and all five Tickets open.

## Non-goals

- Plus-Ones in a Squad (ADR 0007).
- Promoter Codes, attribution or commission on a Squad.
- Accommodation in the Squad checkout; a member adds a room later through the existing route.
- Squads of any size other than five, or several Squads in one checkout.
- Members paying their own shares.
- A public list or leaderboard of Squads, and scoring the Squad Challenge.

## Terms

| Term | Meaning |
|---|---|
| Squad | Five Guests registered and paid for together by their Squad Lead at the Squad price, under a name the Squad chooses; each gets their own Ticket and none brings a Plus-One. |
| Squad Lead | The Guest in a Squad who signs up and pays for all five. |
| Squad share | One fifth of the Squad price, each member's part of what the Squad paid, and what one member's Cancellation gives back. |
| Registration | Now also covers a Guest signed up and paid for by their Squad Lead. |

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
|---|---|---|---|---|---|
| What a Squad buys | Five Guests, no Plus-Ones, ₦200,000 | The committee's poll (3 to 2); with Plus-Ones ten people would get in for ₦20,000 a head, at a loss and open to couples gaming it | Five Guests each with a Plus-One | user | 0007 |
| Size | Exactly five; a bigger group buys two Squads | One price to explain, as said in outreach | Every fifth Guest free | user | |
| Who pays | The Squad Lead, one of the five, pays for all in one checkout | A Squad that half exists while members stall needs releases and drop-out rules there is no time to build | Each member pays a share through a Squad link | user | |
| Shape | Five Registrations, each worth a Squad share, paid in one payment | Tickets, Cancellation, Accommodation, Check-in and changes already work per Registration | One Registration holding five Guests | user | |
| Details asked | Lead: name, phone, email; other four: name and phone, email optional; Squad name | Paystack needs only the Lead's email; five emails would shut out the same people as in Assisted Sales | Email for everyone | user | |
| Same phone twice | Allowed | A Lead may keep a phoneless friend's Ticket; refusing invites made-up numbers | Refused | user | |
| Squad name | Required, 1 to 30 characters, unique in any case among Squads that are paid or still inside their 30 minutes; on each member's Ticket and in Admin; an Admin can rename | The Squad Challenge calls Squads by name; an Admin can rename anything rude | Optional; unique for ever | user | |
| On sale | From an Admin's switch until `squads_end_at`, 2 December 2026 23:59 Lagos; no cap beyond the 200 Places | Launch waits for the committee's yes, not a deploy; moved from 28 November since Squads launch late | Ending with the Change Deadline | user | |
| End and switch | Stop new Squads only; a Squad paid late is judged on Places like any late payment | A Lead mid-payment is never turned away by the clock | Refusing payments after the end | agent | |
| Squad price | Admin setting, whole naira, divisible by 5, at most 5 × the Ticket price; fixed once the first Squad is paid (`squad_price_frozen`, set in that payment's batch) | The share is always whole naira; nobody's Squad is repriced, as ADR 0006 does for ₦50,000 | Fixed in code | user (rules: agent) | |
| Promoter Codes | Never on a Squad; no code field, `?code=` ignored on `/squad` | Squads and codes were sold to clubs as separate deals; commission on ₦40,000 shares would push the floor lower | A code's discount or attribution on a Squad | user | |
| Change Deadline | 28 November for everyone; a Squad bought from 29 November to 2 December has fixed names, and the form says so | The hotel and Door list need fixed names | Moving the Change Deadline | user | |
| Plus-One later | An Admin cannot add or swap a Plus-One on a Squad member | ADR 0007 | Allowed by Admin | user | |
| One member's Cancellation | Allowed; the member's share goes on the Refunds list against the Squad's payment, and the Admin's refunded note is recorded on that member's Registration; the other four stay a Squad | The existing Cancellation per Registration; refunds are by hand in Paystack, which takes partial refunds | Cancelling only a whole Squad | user | |
| Accommodation | Not in the Squad checkout; added later per member by the existing Paystack link route | Five room choices on a phone form, and the Room Block is small | A room per member at checkout | user | |
| Mailing List | The Lead's box covers the Lead only; every other member opts in on their own Ticket page, stored on `tickets.mailing_list` as a Plus-One's is | Consent is each person's own (NDPA 2023); no rebuild of `registrations` to change its CHECK | A box the Lead ticks for all | user (storage: agent) | |
| How one payment pays for five | The Lead's Registration carries the Squad's payment attempts and payment, for all five shares plus one fee; confirmation flips all five in one batch | `payments`, the reference format, the webhook and polling stay as they are; the Places check over everyone outside the Squad gives all five rows one answer | Payments on a `squads` row, rebuilding `payment_attempts` and `payments` | user | |
| Where the form lives | A third option on Register, "A Squad of 5", linking to a new `/squad` page with the form | Keeps the 1,864-line Register page from growing; one place to point outreach at | A third form inside Register | user | |
| Late payment after the name was taken | Paid; the Admin Squads list flags the clash for a rename | Five people paid and have Places | Needs refund | user | |
| Starting a Squad | One D1 batch: the `squads` row is inserted only if Squads are on, before the end, after `sales_open_at`, 5 Places free, the name free and Online Takings fit; the five Registrations insert only if that row was written | The same race safety as the last Place, for both Places and names | Read then write | agent | |
| Online Takings | A live Squad Hold counts as one payment with one fee | Five fees on ₦40,000 would overstate it by about ₦1,700 a Squad | Counting per Registration | agent | |
| Rename audit | Logged as `squad.renamed` against the Lead's Registration | Avoids rebuilding `audit_log` for a new subject type | A `squad` subject type | agent | |
| Free Workout Pass holders | `upgradeSweatPasses` runs for each member | A member with a pass gets it upgraded, as any Guest does | Lead only | agent | |
| Door | No change | Each member is a Guest with a Guest Ticket | Showing the Squad at the gate | agent | |
| Deletion on 31 January 2027 | `squads` rows deleted after `registrations`; `totals` gains `squads` | The name is no longer needed; the count is | Keeping names | agent | |
| Leading two Squads | Allowed, by checking out twice | A group of ten is two Squads | Refused | agent | |
| Rep sales | Slice 2, straight after online | Online goes first; until then people at the pop-up buy on their own phones | Online only | user | |

## Design

**Data** (migration `0023_squads.sql`).
- `squads`: `id` (UUID), `name`, `name_key` (`lower(trim(name))`, not UNIQUE: a name frees when its Hold expires), `lead_registration_id`, `created_at`, `channel` (`online`, `assisted`).
- `registrations` gains `squad_id` (NULL outside a Squad) and `share_refunded_at`, `share_refunded_by`, `share_refund_note` for a cancelled member's share.
- `settings` gains `squad_price_kobo` (default 20,000,000), `squads_on` (0), `squads_end_at` (2026-12-02T23:59:00+01:00), `squad_price_frozen` (0), with CHECKs: price divisible by 500 kobo and at most 5 × `price_kobo`.
- `totals` gains `squads`.
- Each member's Registration: `amount_due` and `ticket_kobo` are the Squad share, `discount_kobo` 0, `promoter_id` NULL, `has_plus_one` 0, `has_room` 0. `placesTakenSql` needs no change: five rows take five Places.

**Rules in one place** (`src/lib/squads/`). `readSquad(input)` cleans and checks the form (Squad name 1 to 30 characters, Lead as `readRegistration`, members name and phone with optional email), returning fields to fix in form order. `squadOpenSql(now)` holds "on, before the end, after `sales_open_at`". `squadNameFreeSql(key, now, exceptSquad)` is true when no other Squad with that key has a member paid or held inside its 30 minutes. Both are embedded in the statements that write, never read before.

**Starting a Squad** (`createSquadHold`). One batch:
1. `INSERT INTO squads ... SELECT ... FROM settings s WHERE squadOpen AND nameFree AND placesTaken + 5 <= capacity AND withinTakingsLimit(squad price)`.
2. Five `INSERT INTO registrations ... SELECT ... WHERE EXISTS (SELECT 1 FROM squads WHERE id = ?)`, all `held`, `online`, the same `hold_expires_at`, the Lead's with `guest_email` and the Lead's Mailing List answer; then `UPDATE squads SET lead_registration_id`.
If the first writes nothing, nothing is written, and the display-only reasons follow in this order: `squads-closed`, `name-taken`, `takings-limit`, `sold-out` (fewer than 5 Places, with how many are left).

**Paying** (`startPayment`, `confirmPayment`). `startPayment` takes the Lead's Registration as today; for a Lead, the attempt's `amount_kobo` is `withPaystackFee(SUM(amount_due) over the Squad)`, and a failed initialise expires all five. `confirmPayment`, finding the attempt's Registration is a Squad Lead:
- flips every Registration `WHERE squad_id = ? AND status IN ('held', 'expired')` to `paid`, with the condition that Places taken by everyone outside the Squad plus 5 fit the capacity, so all five get the same answer;
- the fallback marks all five `needs_refund`;
- issues a Guest Ticket per member (five codes bound), queues each member's Ticket email and WhatsApp, runs `upgradeSweatPasses` per member, sets `squad_price_frozen` and the existing price freeze.
`withinTakingsLimitSql` groups live Holds by `COALESCE(squad_id, id)` so a Squad counts one fee.

**Pages.**
- Register: a third option card, "A Squad of 5", shown while Squads are open, linking to `/squad`; the card says ₦200,000 for five.
- `/squad`: the form (Squad name; Lead's name, phone, email and Mailing List box; members 2 to 5, name and phone, "Their email (optional)"), the price with the fee shown before Pay, a line after 28 November that names are final, Turnstile, Pay. Closed: says Squads are not on sale and links to Register. No code field.
- `/register/done`: for a Squad, all five Tickets under the Squad's name, each with Send on WhatsApp to that member's phone.
- Ticket page and Ticket email: "Squad: <name>" on each member's Ticket; members other than the Lead get the Mailing List opt-in the Plus-One has.

**Admin.**
- Settings: Squad price, Squads on, Squads end; the price fixed once `squad_price_frozen`.
- `/admin/squads` (Admin menu): each Squad's name, Lead, five members with status, channel, paid time, and a flag where a paid name is shared with another paid Squad; Rename, which checks `squadNameFree`.
- Guest list and CSV: a Squad column. Guest page: the Squad, linked; Add or Swap Plus-One refused with `squad`.
- Cancellation of a member: unchanged statement. The Refunds list gains a reason `squad-share`, one row per cancelled member of a paid Squad, amount = the member's `amount_due`, reference = the Squad's payment; `NOT_SETTLING` treats a Squad Lead's payment as settled while the Squad is paid, so a cancelled Lead lists their share, not the whole payment. Mark refunded on a `squad-share` row writes `share_refunded_*` on that member. A Squad that is `needs_refund` lists its full payment as `late`, as today. The deletion's `refunds_kobo` adds refunded shares.

**Assisted Sale** (slice 2, `recordAssistedSquad`, `/rep`). The same form fields, no Hold, no fee: one batch inserts the `squads` row with the same open, name and Places conditions, then five `paid` Registrations with the Rep and payment method; the Rep's balance owes the Squad price through `amount_due` as today. Tickets go out as for an Assisted Sale, with Send on WhatsApp per member.

**Deletion** (`src/lib/retention.ts`). `totals.squads` counts Squads with a paid member; `DELETE FROM squads` after `registrations`; the Mailing List copy reads every Ticket with `mailing_list = 1`, not only Plus-Ones'.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| Two Squads take the last 5 Places, or one name | The conditions sit in the `squads` INSERT and the five Registrations depend on it in the same batch; tests race two Squads for each |
| A late payment pays some members and refunds others | One UPDATE over `squad_id` whose Places condition excludes the Squad's own rows; a test fills Places to 4 free and pays late |
| Paystack asked for one amount, the record holds another | The attempt amount is computed in SQL from the five `amount_due` values; tests assert the attempt, fee and confirm |
| A cancelled Lead puts the whole ₦202,150 on Refunds | `NOT_SETTLING` treats a paid Squad's payment as settled; a test cancels the Lead and sees one ₦40,000 row |
| The Squad price changed under paid Squads | `squad_price_frozen` set in the paying batch; settings save refuses |
| A Squad price that does not split | CHECKs on whole naira divisible by 5 and at most 5 × the Ticket price |
| A Promoter Code slips onto a Squad | No code input; `createSquadHold` takes no code; a test posts `code` and sees ₦200,000 |
| Online Takings overstated or understated near ₦8m | Grouping by `COALESCE(squad_id, id)`; a test with a live Squad Hold |
| Five Ticket emails eat the 100-a-day Resend quota | Only members who gave an email; the on-screen Tickets and WhatsApp buttons carry the rest |
| A rude Squad name on five Tickets | Admin Rename |

## Test plan

| Seam | What it proves | Fails on the old code |
|---|---|---|
| `readSquad` | Field rules, order of fields to fix, same phone allowed | Yes |
| `createSquadHold` (`test/worker/squads.test.ts`) | Five held Registrations at the share; refused when closed, ended, before sales open, 4 Places left, name taken in another case, past the takings limit; a name frees after expiry; two Squads race for 5 Places and for a name, one wins | Yes |
| `startPayment` on a Lead (`online-checkout.test.ts`) | Attempt is ₦202,150; a failed initialise expires all five | Yes |
| `confirmPayment` on a Squad (`online-confirm.test.ts`) | Five paid, five Tickets, emails only for members with one, price frozen; late with Places gone: five Needs refund; late with the name taken: paid and flagged | Yes |
| `withinTakingsLimitSql` (`takings` tests) | A live Squad Hold counts one fee | Yes |
| Changes and Cancellation (`changes.test.ts`, `cancel.test.ts`) | Plus-One refused on a member; rename until the Change Deadline; cancelling the Lead or a member lists one share | Yes |
| Refunds (`refunds` tests) | `squad-share` rows and marking one refunded | Yes |
| Settings (`admin-settings.test.ts`) | Squad price rules and freeze | Yes |
| Retention (`retention.test.ts`) | `totals.squads`, `squads` deleted, members' Mailing List answers copied | Yes |
| Assisted Squad (slice 2, `assisted-sale.test.ts`) | Five paid, Rep owes ₦200,000, same refusals | Yes |
| `/squad` and `/register/done` (Playwright, fresh worktree database, fake Paystack) | Form errors, pay, five Tickets on screen; closed page; Register's third card | Yes |

Real-environment checks:
- On staging, switch Squads on, pay a Squad in Paystack test mode on a phone, open all five Tickets, check the Paystack amount is ₦202,150, then cancel one member and see a ₦40,000 row on Refunds.
- On staging, check-in one member's Ticket on the Door screen as a Guest.

## Delivery

1. Online Squads, one PR, in this order: migration, `src/lib/squads/` and settings; `createSquadHold`; payment and confirmation; `/squad`, Register's card and `/register/done`; Ticket page and email; Admin Squads, guest list, changes and refunds; retention. Blocked by nothing; merges with Squads switched off.
2. Assisted Squads, a second PR. Blocked by 1.

Squads reach Guests only when an Admin switches them on after the committee agrees.

## Open questions

- Whether the committee accepts the Squad as proposed (₦200,000, five Guests, no Plus-Ones, on sale until 2 December): the Organising Committee, through Opeyemi; ADR 0007 moves from proposed to accepted then.
