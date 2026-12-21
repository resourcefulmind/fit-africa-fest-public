# Sweat Pass

Status: confirmed 2026-10-28 · Mode: interactive

Part of `docs/specs/fit-africa-fest.md`; terms are in `GLOSSARY.md`.

## Problem

Ada wants everyone in the gym groups to register, including people who only want the free morning workout, so the committee can accredit them at 6am and follow them up about the night. Today `/register` sells only the paid full-day Ticket: a morning-only person cannot sign up, the Door has no record to admit them against, and nobody can reach them afterwards.

## Success criteria

- [ ] On `/register`, a person chooses The Sweat, gives a name, a phone and an email, passes Turnstile, and sees their Sweat Pass with its QR code at once, including before paid sales open on 1 November.
- [ ] A second sign-up with the same adult's phone number or email creates no second Sweat Pass: it resends the existing one and shows only a masked email.
- [ ] A parent or guardian can sign up several children aged 13 to 17 with their own phone and email, one Sweat Pass per child's name.
- [ ] The Sweat Pass page says it is for the morning workout only and, for an adult, offers The Rave; paying for a Ticket with the same phone number marks the Sweat Pass upgraded, and its page then points to the Ticket and shows no QR code.
- [ ] Sweat Pass emails and WhatsApp messages send only when no paid Ticket or room link message is waiting, and a Sweat Pass email is never sent while fewer than 40 of the day's 100 Resend emails are left.
- [ ] Sweat Passes take no Place: Places left, Online Takings, Rep balances, the guest list and the Refunds list are unchanged by any number of them.
- [ ] The Admin dashboard shows how many Sweat Passes exist and how many were upgraded, and an Admin can download them as CSV.

## Non-goals

- Door scanning: #18 and #19 build it and must admit Sweat Passes by the rule in Design > Door.
- Leads: the Admin page that lists, corrects, resends and cancels Sweat Passes and unfinished payments, and the 8am email, are their own ticket.
- A Plus-One on a Sweat Pass.
- Reps or Door Staff creating Sweat Passes: walk-ins sign up on their own phone from a poster at the gate.
- A cap on Sweat Passes.

## Terms

| Term | Meaning |
| --- | --- |
| The Sweat | The morning workout, open to everyone with a Sweat Pass or a Ticket. |
| The Rave | The after party at night, open only to people with a Ticket. |
| Sweat Pass | The free right of one named person, aged 13 or over, to enter The Sweat only, shown as a QR code; not a Ticket, and it takes no Place. |
| Upgrade | A Sweat Pass holder aged 18 or over paying for the whole day, which replaces their Sweat Pass with a Ticket. |
| Check-in, Wristband | Now cover a Sweat Pass too; everyone at The Sweat gets the same workout band. |

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
| --- | --- | --- | --- | --- | --- |
| Where Sweat Passes live | Their own `sweat_passes` table, beside `tickets` | Every Place, money, guest list, room and refund query reads paid Registrations and stays exactly as tested | A Ticket of a new kind on a zero-naira Registration | user | 0005 |
| Name | Sweat Pass for The Sweat; the paid option shown as Sweat + Rave | Follows the flyer's "Sweat by day. Rave by night."; the paid option reads as the rest of the night | Morning Pass; Sunrise Pass; Burn Pass | user | |
| Register | One `/register` page opening with the choice; The Sweat open from launch until 11:00 on 5 December, Sweat + Rave from 1 November at 09:00 | One link for the groups and the gate poster | Separate pages | user | |
| Fields | Name, phone, email (required), Mailing List box, Terms box, Turnstile | Email carries the pass and the follow-up; the bot check guards the email quota | Email optional | user | |
| Duplicates | One adult Sweat Pass per phone and per email; a repeat resends it and shows a masked email | Showing the pass would let anyone who types a number see the name and use the QR code | Show the existing pass | user | |
| Ages | 13 and over (changed from all ages after the committee demo); 13 to 17 is signed up by a parent or guardian with their own phone and email and a tick that they are the parent or guardian; several children per guardian, one per name | The Nigeria Data Protection Act 2023 needs a parent's or guardian's consent for a child's data | 18 and over only | user | |
| Upgrade link | The pass page opens `/register` on Sweat + Rave with name, phone and email filled in; adults only | One tap from interest to payment | A separate upgrade checkout | user | |
| Upgrade match | Once a Registration is paid (online or Assisted Sale), every active adult Sweat Pass whose phone is the Guest's or the Plus-One's is marked upgraded | Counts a person once at the Door however they bought | Match only through the pass link | user | |
| Messages | Email (template `sweat_pass`) and WhatsApp (`sweat_pass_ready`), both after every waiting paid message; email keeps 40 of the daily 100 for paid | Free sign-ups never delay a paid Ticket | No messages; email only | user | |
| Email overflow | Above about 60 Sweat Passes a day for several days, move Resend to its paid plan ($20 a month, 50,000 emails), a settings change | The pass is already on screen and on WhatsApp | Building a digest | user | |
| The Sweat's times in copy | Constants in `src/lib/event.ts` (accreditation 06:00, start 07:00, end 11:00), used by Register, the pass page, the email and the Door rule | Programme items carry no type, so code cannot tell which one is The Sweat | Reading them from the Programme | agent | |
| Admin view now | Dashboard counts and a CSV at `/admin/sweat-passes.csv` | Correcting and resending come with Leads, which lists the same people | A full Admin page now | user | |
| Retention | Deleted on 31 January 2027 unless on the Mailing List, by #20 | Same rule as everyone else | Keep all | user | |
| Free first (5 Nov 2026) | Shown as "Free Workout Pass" for the "Morning Workout"; a bare `/register` opens on it, `?for=rave` opens the paid form; Home's hero button goes to a sign-up form straight under the hero, which posts to `/register?for=sweat` | The committee found people sent the link read it as pay first; the name now says what it costs and gets you | Keeping "Sweat Pass" and the paid form as the default | user | |
| WhatsApp wording | `sweat_pass_ready` keeps its approved wording, "Sweat Pass (Morning Aerobics)" | A new template needs Meta's approval again; the old one still says free | Submitting a renamed template | user | |

## Design

**Data.** Migration `0018_sweat_passes.sql`:

```sql
CREATE TABLE sweat_passes (
  id TEXT PRIMARY KEY,                 -- crypto.randomUUID()
  code TEXT NOT NULL UNIQUE,           -- 26 base32 characters, as tickets.code
  name TEXT NOT NULL,                  -- the person who comes, the child for a minor
  phone TEXT NOT NULL,                 -- digits; the guardian's for a minor
  email TEXT NOT NULL,                 -- the guardian's for a minor
  for_minor INTEGER NOT NULL DEFAULT 0 CHECK (for_minor IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'upgraded')),
  upgraded_registration_id TEXT REFERENCES registrations(id),
  upgraded_at INTEGER,
  mailing_list INTEGER NOT NULL DEFAULT 0, mailing_list_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX sweat_adult_phone ON sweat_passes(phone) WHERE for_minor = 0;
CREATE UNIQUE INDEX sweat_adult_email ON sweat_passes(lower(email)) WHERE for_minor = 0;
CREATE UNIQUE INDEX sweat_minor_name ON sweat_passes(phone, lower(trim(name))) WHERE for_minor = 1;
ALTER TABLE outbox ADD COLUMN sweat_pass_id TEXT REFERENCES sweat_passes(id);
```

A new code is refused if it already exists in `tickets`, so `/t/<code>` always means one thing.

**Register.** `/register` opens with two choices: The Sweat (free) and Sweat + Rave (₦50,000, opening on 1 November at 09:00 as now). The Sweat's form posts `action=sweat` and runs `createSweatPass`, which checks Turnstile, normalises the phone as Assisted Sales do, and inserts in one statement that the unique indexes guard. On a duplicate it queues a resend of the existing pass (at most once an hour per pass) and answers "You already have a Sweat Pass. We've sent it again to b•••@example.com." Success shows the pass page.

**Pass page.** `/t/<code>` looks up `tickets` first, then `sweat_passes`.

- Active: the QR code, "Sweat Pass · morning workout only", and for an adult the upgrade block with "I'm in for the rave", which reads "Opens 1 November at 9am" before paid sales open and is hidden when Sold Out.
- Upgraded: "Upgraded. You're in for the whole day." and a link to the Ticket of the Registration that upgraded it; no QR code.

**Upgrade.** `/register?pass=<code>` prefills name, phone and email from an active adult pass. The batch that marks a Registration paid (`confirmPayment`, `recordAssistedSale`) also runs `UPDATE sweat_passes SET status = 'upgraded', upgraded_registration_id = ?, upgraded_at = ? WHERE status = 'active' AND for_minor = 0 AND phone IN (guest_phone, plus_one_phone)` and cancels the pass's waiting messages.

**Messages.** Both drains order waiting rows paid first (`ORDER BY o.sweat_pass_id IS NOT NULL, o.send_after, o.id`) and take a Sweat Pass row only when no paid row is due. The email claim for a Sweat Pass row also requires the day's sent count below `RESEND_DAILY_LIMIT - 40`. A row whose pass was upgraded is dropped with reason "upgraded". The email (subject "You're in: your Fit Africa Fest Sweat Pass") carries the QR code, The Sweat's times, the venue, and for an adult the upgrade block.

**Door** (built in #18 and #19). An active Sweat Pass checks in once to The Sweat, which the Door phone reads as 05:00 to 11:00 Lagos time, and gets the workout band like everyone else. From 11:00 it shows red with "Sweat Pass: morning workout only." An upgraded pass shows "Upgraded: scan their Ticket."

**Admin.** The dashboard's Places panel gains "Sweat Passes: 312, 18 upgraded". `/admin/sweat-passes.csv` lists name, phone, email, under 18, status, Mailing List and created time, for Admins only.

**Terms and Privacy.** A Sweat Pass section: what it collects, that it is used for the pass, the Door and messages about this year's Fit Africa Fest including The Rave, the guardian rule for under 18, and deletion on 31 January 2027 unless on the Mailing List.

**Copy** (agreed 28 October):

```text
The Sweat · Free
The morning workout. Accreditation from 6am, we move at 7, done by 11am. Bring anyone, any age.
[Get my Sweat Pass]

Sweat + Rave · ₦50,000
The workout, then the after party from 8pm till late. You and a Plus-One.
[Get my ticket]

You're in for The Sweat.
Show this at the gate on Saturday 5 December. Accreditation opens at 6am.

You sweat by day. Now rave by night.
The after party starts at 8pm. ₦50,000 gets you and a Plus-One in.
[I'm in for the rave]

Upgraded. You're in for the whole day.
Your Sweat + Rave ticket replaces this pass. [Open my ticket]
```

## Risks and safeguards

| Risk | Safeguard |
| --- | --- |
| Bots create passes and spend the email quota | Turnstile, one adult pass per phone and per email, resend at most hourly, and the 40-email reserve for paid |
| A busy sign-up day delays paid Tickets | Paid rows always drain first on both channels; Sweat Pass email stops at 60 a day |
| Someone types another person's phone to get their pass | A repeat never shows the pass; it resends to the email on file, masked on screen |
| One QR code shared among friends | One Check-in per pass (#18 and #19) |
| A child's data without consent | Guardian's phone and email with an explicit tick; no upgrade offered on a minor's pass |
| A person holds both a pass and a Ticket under different phones | Accepted: the pass only admits to The Sweat, so they are counted twice at most in the morning |
| The Sweat's times change after printing | Accepted: the constants change in one line |

## Test plan

| Seam | What it proves | Fails on the old code |
| --- | --- | --- |
| `createSweatPass` (worker) | Creates one pass; refuses a repeat adult phone or email and queues one resend; several minors per guardian; Turnstile required; open before sales open and closed after 11:00 on 5 December | Yes: no such function |
| Places, takings, Rep balance, guest list, refunds (worker) | Unchanged after 50 Sweat Passes | Yes: the new table must not leak into them |
| Email and WhatsApp drains (worker) | Paid rows go first; a Sweat Pass email waits while fewer than 40 are left; an upgraded pass's rows drop | Yes |
| `confirmPayment`, `recordAssistedSale` (worker) | A matching adult pass is upgraded for the Guest's and the Plus-One's phone; a minor's pass is not | Yes |
| `/t/<code>` (e2e) | Active pass shows QR and upgrade; upgraded pass shows the Ticket link and no QR; minor's pass has no upgrade | Yes |
| `/register` (e2e) | The choice, the free form at 390 and 1440, the duplicate message, the prefilled upgrade | Yes |
| `/admin/sweat-passes.csv` (e2e) | Admins only, the columns above | Yes |

Real-environment check: on staging, sign up with a real phone and email, receive the email, sign up again and get the masked resend, then pay through the fake Paystack with the same phone and see the pass page change to Upgraded.

## Delivery

1. **Sign-up and pass page**: migration, `createSweatPass`, the choice and form on `/register`, the pass page, Terms and Privacy, dashboard counts. Demoable alone. Blocked by: nothing.
2. **Messages**: the Sweat Pass email and WhatsApp, paid-first ordering and the reserve. Blocked by: 1.
3. **Upgrade and CSV**: the prefilled form, the upgrade in both payment paths, the upgraded page, the CSV. Blocked by: 1.

Slices 1 and 2 ship as one PR so a sign-up gets its email from day one; slice 3 is the second PR.

## Open questions

- The printer for the Wristbands, and its proof of the white workout band (`brand/wristbands/wristbands-print.pdf`): Ada.
- Whether the gate poster says "Get your Sweat Pass" with a QR code to `fitafricafest.com/register`: Ada.
