# Promoter Codes

Status: confirmed 2026-11-10 · Mode: interactive

Part of `docs/specs/fit-africa-fest.md`; terms are in `GLOSSARY.md`; the price rule is ADR 0006.

## Problem

Run clubs, gyms, dance studios, creators, estates, alumni groups and companies are being asked to sell Fit Africa Fest to their own people for a commission. Today the site cannot give a Promoter's people a discount, cap how many get it, or say which Promoter brought which Registration or Free Workout Pass. Every deal would be a promise tracked by hand in WhatsApp, and a discount would mean an Admin changing the one ₦50,000 price for everyone, which the price freeze forbids.

## Success criteria

- [ ] An Admin creates a Promoter from a name, contact person, contact phone, a percentage and a limit, and gets a working code such as `EKORUN`, with no code change or deploy.
- [ ] `/register?for=rave&code=EKORUN` shows ₦50,000 struck through beside the discounted price, Paystack charges the discounted price plus its fee, and `confirmPayment` accepts the payment.
- [ ] With one slot left on a code, two Guests holding at the same moment cannot both get the discount.
- [ ] An ended, switched-off or used-up code shows a message on the form, and the same Guest can remove it and pay ₦50,000.
- [ ] A Rep records an Assisted Sale with a code; the sale counts on that code and the Rep's balance owes the discounted amount.
- [ ] `/register?code=EKORUN` on the free form saves the Promoter on the Sweat Pass, and the pass's Upgrade link opens the paid form with that code applied.
- [ ] `fitafricafest.com/?code=EKORUN` shows "Invited by Ekorun Run Club" above Home's sign-up form, credits the free sign-up to Ekorun, and Home's ticket links carry the code while it works.
- [ ] The Admin Promoters page and its CSV show, per code: paid Registrations, people, money taken, discount given, Sweat Passes and slots left; the Promoter's private link shows the same totals and no Guest's details.
- [ ] A code's percentage cannot change once anyone has paid or started paying with it, and its limit cannot go below its paid Registrations.
- [ ] Late payments on a code are honoured until the code is one over its limit; a later one is marked Needs refund.
- [ ] The Guest's Ticket email and Ticket page say "Paid ₦45,000 with code EKORUN".
- [x] On a staging run of the 31 January deletion, every Promoter keeps its name, code and totals and loses its contact person, contact phone and notes.

## Non-goals

- Squad tickets: the second way to pay less (ADR 0006), built once the committee says what a squad includes.
- More than one code on a Registration, or a code with a squad ticket.
- The estates' one free Ticket per 10 sold: handled by hand when an estate gets there, since Paystack cannot charge ₦0.
- Working out or paying commission, and moving a Promoter between commission tiers: done by hand from the report.
- Fixed-naira discounts, and discounts on Accommodation.
- Promoters signing in, or creating their own codes.

## Terms

| Term | Meaning |
|---|---|
| Promoter | A club, gym, studio, creator, community or company that sells Fit Africa Fest to its own people for a commission. Not a Partner, which is a Sponsor or Vendor. |
| Promoter Code | A Promoter's code, made from their name, that takes a set percentage off the Ticket price for a limited number of Registrations and marks which Promoter brought each Registration or Sweat Pass. Shown to Guests as "code". |
| Limit | How many Registrations a Promoter Code can discount; a Registration counts once with or without its Plus-One. |

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
|---|---|---|---|---|---|
| Name | Promoter and Promoter Code | "Partner" already means a Sponsor or Vendor, in the glossary, on `/partners` and in Admin | Partner; Ambassador; Affiliate | user | |
| Price rule | ₦50,000 stays frozen; a code takes a fixed percentage off it; squads come later | The announced price stands; nobody on the same code pays differently | Unfreezing the price; tiers; early bird | user | 0006 |
| What the code is | Made from the name: capitals, letters and digits, up to 12; the Admin can shorten it before saving; a number is added when taken; matched in any case | Easy to say, type and spot in the report | Random codes | user | |
| Discount | Whole percent from 1 to 50, off the Ticket price only, rounded down to whole naira; the room stays full price; the Paystack fee is worked out on the new total | Simple to explain; the cap stops a typo giving tickets away until the committee sets a floor | Fixed naira; discounting rooms | user | |
| Limit counts | Registrations: a paid one takes a slot, a Hold only during its 30 minutes, a Cancellation gives it back; checked in the statement that writes | ₦50,000 buys a Registration with or without a Plus-One; the same race safety as the last Place | Counting people | user | |
| Late payment past the limit | Honoured at the discounted price while the code is at most one over its limit; any later one is marked `needs_refund` and refunded by hand (changed 10 Nov 2026 after the security review) | A Hold's slot frees when it expires, so honouring every late payment let someone leave checkouts unpaid and stretch a limit without end; one over keeps the honest late payer whole | Honouring every late payment; refunding all past the limit | user | |
| End | An end date per code, default Friday 4 December 2026 23:59 Lagos; the Admin can switch a code off at any time; a Hold made before the end keeps its price | Matches the rollout calendar; a Guest mid-payment is never repriced | No end date | user | |
| Using a code | A `?code=` link applies it; a "Have a code?" field with an Apply button reloads the form with the price; a bad code shows why and never blocks paying full price; Pay or Record sale with a code whose price was not shown reloads with the price instead of charging | Works without JavaScript on a cheap Android on mobile data; no endpoint for testing codes quickly; the Guest and the Rep always see the price charged | Live check while typing | user | |
| Assisted Sales | The Rep types the code; the sale counts on it; the Rep collects and owes the discounted amount | One rule for both channels | Codes online only | user | |
| Upgrades | Codes work on an Upgrade, and a pass's Promoter carries into its Upgrade link | Credit follows the person the club brought | Online sales only | user | |
| Free Workout Pass | `?code=` on the free form saves the Promoter on the Sweat Pass; no limit, no commission | Shows who brings people without paying for free sign-ups, which would invite fake ones | Commission per free pass; not tracking | user | |
| Home from a club's link (10 Nov 2026) | `/?code=` names the Promoter ("Invited by Ekorun Run Club") above Home's sign-up form, which credits it; Home's ticket links carry the code while it works; the free forms have no code box; Admin's free link is Home's | The outreach messages link to Home; the invite feels personal and nothing on the free form mentions money | A code box on the free form; crediting only `/register?code=` | user | |
| Guessable codes | Accepted | The limit caps the cost, and the sale still counts to the Promoter | Random codes | user | |
| Changes after sales | Limit (never below paid) and end date change any time; the percentage is fixed once any Registration on the code is paid, held, or expired and still payable late (agent, after the code review: a Hold can be paid at its old percentage) | Two Guests on one code never pay differently | Fully editable; fixed only after the first paid one | user | |
| Who manages codes | Admins only | Money and promises to Promoters | Reps too | user | |
| Promoter details | Name, contact person, contact phone, notes; no bank details | Commission is paid by transfer, asked for at payout | Storing bank details | user | |
| Report | Admin page and CSV per code; commission worked out by hand from the report's money taken | Paid by transfer at payout, so a figure on the page adds nothing | Computing commission | user | |
| Club discount (16 Nov 2026) | 10% off on every club's code, so ₦50,000 becomes ₦45,000 | Covers food, drinks, the venue and security per person while still attractive to the clubs | 7%; 12% | Organising Committee poll, 3 votes | |
| Commission (16 Nov 2026) | 10% of the ticket money paid after the discount, which is the report's money taken: ₦4,500 on a ₦45,000 ticket; not on the service fee, a Deluxe Suite, a refunded or cancelled Registration, or a Free Workout Pass | The club never earns on money not received; the usual base for affiliate and ticketing commission | 10% of ₦50,000 (₦5,000 a ticket) | Organising Committee poll, 3 votes | |
| Promoter's own view | `/promoter/<random token>`, totals only, `noindex`; the Admin can make a new link, which stops the old one | Saves answering "how many have we sold?" by DM and shows no Guest's details | Admin shares counts by hand | user | |
| Guest's record | "Paid ₦45,000 with code EKORUN" on the Guest's Ticket email and Ticket page; not on the Plus-One's | Settles "how much did I pay?"; the Plus-One's Ticket never shows money | No mention | user | |
| Retention | On 31 January 2027, each Promoter's totals are written onto it, then its contact person, phone and notes are cleared, in the deletion's batch | The deletion removes every Registration and Sweat Pass the totals come from | Keeping contacts; losing totals | user | |

## Design

**Data** (migration `0022_promoter_codes.sql`).
- `promoters`: `id`, `name`, `code` (unique, stored in capitals), `percent` (1 to 50), `max_registrations`, `ends_at`, `active`, `contact_name`, `contact_phone`, `notes`, `view_token` (unique, random), `created_at`, and, written only by the deletion, `final_registrations`, `final_people`, `final_kobo`, `final_discount_kobo`, `final_sweat_passes`.
- `registrations` gains `promoter_id`, `discount_kobo` (0 when no code) and `ticket_kobo`, what the Ticket cost when the Registration was made, which the report and the Ticket's paid line read because the price can change while a Hold waits. `amount_due` stays the single amount everything reads, so Online Takings, the Paystack fee, `confirmPayment`, Rep balances and refunds need no change.
- `sweat_passes` gains `promoter_id`.

**Codes** (`src/lib/promoters/`). `promoterCodeFrom(text)` keeps A to Z and 0 to 9 in capitals, cuts to 12, and the create statement adds the lowest free number when the code is taken. A shortened code is checked the same way. Every create and change writes the audit log (`promoter.created`, `promoter.changed`, `promoter.link_renewed`) with no contact details in `detail`. A code a Guest or Rep types is matched whole (`typedCode`, up to 40 characters), never cut to 12, so a longer typo matches no other Promoter's code. The percentage update has `AND (percent unchanged OR no Registration on this code is paid, held, or expired with a Paystack checkout)` (`pricedOnCodeSql`); cancelled and `needs_refund` ones do not count, and the Admin form shows the percentage as fixed by the same rule; the limit update has `AND ?new >= (paid Registrations on this code)`; a refused change names why.

**A code is usable** at instant `now` when it is `active`, `now < ends_at`, and its slots taken (paid Registrations plus Holds not expired, the same shape as `placesTakenSql`) are below `max_registrations`. `promoterCodeUsableSql` holds that rule once and both writers embed it, never a read before the write.

**Hold** (`createHold`). `RegisterInput` gains `code`. With a code, the INSERT joins `promoters p ON p.code = upper(?code)`, adds the usable condition to its `WHERE`, and writes `promoter_id`, `discount_kobo = (s.price_kobo * p.percent / 10000) * 100`, and `amount_due = amountDueSql - discount_kobo`; the Online Takings check uses the same discounted amount. When the INSERT writes nothing, the after-the-fact reasons gain `code-unknown`, `code-ended` and `code-used-up`, checked before Places so the Guest learns it is the code. No code behaves exactly as today.

**Register page.** `?code=` is read on both forms and kept when switching between them. The paid form shows "Have a code?" with Apply; Apply posts the form, which reloads with the fields kept and either the price struck through ("₦50,000 ₦45,000 with code EKORUN") or the reason and a Remove link. Pay creates the Hold with the code, but only when the code is the one whose price was shown (`appliedCode`); otherwise the form reloads with that price. A hidden Pay button comes first in the form, so Enter pays. The free form keeps the code in a hidden field and shows "Invited by …" for any known code. Near the Paystack limit, a usable code's discounted price is what checkout availability tests. The Upgrade link from a pass (`/register?pass=`) looks up the pass's Promoter when the page loads and applies its code while it is still usable.

**Late payment.** `confirmPayment` pays a Hold inside its 30 minutes as before. A payment for an expired Hold on a code is paid at its discounted amount only while everything else on the code (paid Registrations and Holds inside their 30 minutes) is at most its limit (`codeAllowsPaymentSql`), so the code ends at most one over even with late payments and live Holds together; otherwise the existing late-payment path marks it `needs_refund`. The confirmation page tells the Guest the places, or the discounted tickets on their code, had gone, and the Refunds list says the Places had gone or the code was past its limit.

**Home** (`/?code=`). `promoterInvite` names the Promoter of any known code; Home shows "Invited by …" above its sign-up form, puts the code in that form, and adds it to every ticket link while the code is usable. The edge cache keys on the whole URL, so each code's Home is its own entry.

**Assisted Sale** (`recordAssistedSale`, `/rep`). `SaleInput` gains `code`; the INSERT gets the same join, usable condition and amounts as the Hold, and the same three refusals. The form shows the price to collect once a code is applied, with the same Apply and Remove code buttons; Record sale with a code the Rep has not applied reloads with the price instead, so the cash collected and the balance owed agree. Both INSERTs take their join, condition and columns from `promoterCodeSql`.

**Free Workout Pass** (`createSweatPass`). A usable or ended code writes `promoter_id`; an unknown code is ignored, so a typo never stops a free sign-up. A repeat sign-up that resends an existing pass leaves its Promoter as it was.

**Admin** (`/admin/promoters`, in the Admin menu beside Sponsors). A list with each code's totals, a create form (name, code shown from the name and editable, percent, limit, end date defaulting to 4 December 23:59, contact person, phone, notes), and per Promoter: edit, switch off, copy the ticket link, copy the Home link for Free Workout Passes, copy the private link, make a new private link. CSV at `/admin/promoters.csv`, which also carries each code's percentage, limit, end and status (Working, Ended, Switched off or Used up); the private page shows the percentage and status too, and an Assisted Sale's audit entry names its code. Totals per code:
- paid Registrations, and people (Guests plus Plus-Ones);
- money taken: sum of `ticket_kobo`, never the room;
- discount given: sum of `discount_kobo`;
- Sweat Passes with that Promoter;
- slots left: `max_registrations` less slots taken, never below 0.

Cancelled and `needs_refund` Registrations count nowhere.

**Promoter page** (`/promoter/<token>`). Name, code, ends, and the totals above, with `noindex` and no names, phones or emails; an unknown token is a 404.

**Ticket email and Ticket page.** For a Registration with `promoter_id`, the Guest's Ticket shows "Paid ₦45,000 with code EKORUN" from `ticket_kobo`; the Plus-One's shows nothing new.

**Deletion** (`src/lib/retention.ts`). Before the `DELETE`s, one statement writes the `final_*` totals onto every Promoter, and another clears `contact_name`, `contact_phone` and `notes`; both join the existing batch, so all of it happens or none. Audit rows for `promoter` stay, as they hold no contact details.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| Two Guests take a code's last slot | The usable check sits inside the INSERT, like the last-Place check; a test races two Holds |
| Paystack is asked for one amount and the record holds another | `amount_due` is the one discounted amount every reader uses; tests assert the attempt, fee and confirm on a discounted Registration |
| An Admin typo gives Tickets away (for example 90%) | Percent limited to 1 to 50 in the database and the form |
| A code is changed under Guests who already paid or are paying | Percentage fixed once a Registration on the code is paid, held, or expired with a Paystack checkout, enforced in the UPDATE |
| A bad code blocks a sale | Every code refusal offers Remove code and full price, on Register and on the Rep form; the free form ignores unknown codes |
| Late payments stretch a code's limit | A late payment is paid only while the code would end at most one over, counting paid Registrations and live Holds; a test pays two late and one live on a limit of 1 |
| The private link leaks | Totals only, no Guest details; the Admin can make a new link |
| Totals lost on 31 January | `final_*` written in the same batch as the deletion; staging drill |
| Code applied to the room by mistake | Discount computed from `price_kobo` only; a test with a room asserts the room is full price |

## Test plan

| Seam | What it proves | Fails on the old code |
|---|---|---|
| `promoterCodeFrom` | Capitals, letters and digits, 12 characters | Yes |
| Promoter create and change (`test/worker/promoters.test.ts`) | Code made and numbered when taken; percent fixed after a paid sale; limit not below paid; audit rows have no contact details | Yes |
| `createHold` with a code (`online-hold.test.ts`) | Discounted `amount_due` and `discount_kobo`; room full price; ended, off, unknown and used-up refusals; an expired Hold frees its slot; a Cancellation frees it; two Holds race for the last slot and one wins | Yes |
| `startPayment` and `confirmPayment` on a discounted Hold (`online-checkout`, `online-confirm`) | The attempt carries the discounted amount plus fee; confirm accepts it; late payments are paid until the code is one over, then marked Needs refund | Yes |
| `recordAssistedSale` with a code (`assisted-sale.test.ts`) | Discounted amount, counts on the code, Rep balance owes it, same refusals | Yes |
| `createSweatPass` with a code | Promoter saved; unknown code ignored; a resend keeps the original Promoter | Yes |
| Report SQL and CSV | Totals per code; cancelled and `needs_refund` excluded | Yes |
| `/promoter/<token>` | Totals shown; no name, phone or email in the HTML; unknown token is 404; a renewed link stops the old one | Yes |
| Retention (`retention.test.ts`) | `final_*` written, contacts cleared, in the one batch | Yes |
| Register and Rep forms (Playwright, on a fresh worktree database) | `?code=` link shows the struck-through price; Apply; Remove; pay with the fake Paystack | Yes |

Real-environment checks:
- On staging, create a 10% code with a limit of 1, pay through Paystack test mode with it on a cheap Android on mobile data, see the Ticket say "Paid ₦45,000 with code …", then see the same code refused as used up.
- On staging, run the 31 January deletion early with `RETENTION_AT` and check the Promoters page still shows totals with no contacts.

Results, 16 November 2026, on staging at `1d95c85`:
- Payment: an Admin created `STAGINGTESTP` at 10% with a limit of 1, and its ticket link showed ₦50,000 struck through to ₦45,000 (₦45,847 with the ₦847 service fee).
- Payment: paid with Paystack's test card in test mode on a desktop browser, and the Ticket page said "PAID ₦45,000 with code STAGINGTESTP".
- Payment: the same link then said "That code has been used as many times as it can be. Remove it to pay the full price." and offered ₦50,929.
- Payment: run again by Opeyemi on an Android phone the same day, with no problems.
- Deletion: staging was deployed with `RETENTION_AT` set to `2026-11-16T14:00:00+01:00`, and the minute job ran the deletion within a minute.
- Deletion: Registrations, Tickets, payments, Free Workout Passes, the outbox and sessions went to 0, and the paid Ticket's page returned 404.
- Deletion: the Promoter kept its name, code and `final_*` totals (1 Registration, ₦45,000 paid, ₦5,000 discount), and its contact person, contact phone and notes, set for the drill, were cleared.
- Deletion: `totals` held the event's figures and `mailing_list` the one person who opted in.
- Deletion: checked in D1, not on the Promoters page, before staging was redeployed with `RETENTION_AT` empty and its database restored with D1 Time Travel to the bookmark taken before the drill.

## Delivery

One PR, built in this order; each step is demonstrable on its own.

1. Migration, `src/lib/promoters/` and the Admin Promoters page: an Admin can create, edit and switch off codes. Blocked by nothing.
2. Online: `createHold`, the Register page's code field, Apply and the struck-through price, through to a paid Ticket. Blocked by 1.
3. Assisted Sale with a code. Blocked by 1.
4. Free Workout Pass and the Upgrade link carrying the code. Blocked by 2.
5. Report, CSV and the Promoter page. Blocked by 2 and 3.
6. Ticket email and Ticket page line; retention. Blocked by 2.

Nothing goes live to Guests until an Admin creates a code, so the PR can merge before the committee agrees.

## Open questions

- Whether the form's 50% cap should come down to the committee's 10%: the user.
- What a squad ticket includes, for the next build: the committee's poll leaned to 5 people paying for 4 with no Plus-Ones (3 votes to 2 for 5 Tickets with Plus-Ones paying for 4), and chose a squad challenge on the day as the biggest groups' extra (4 votes); to settle when the squad build starts.
