# Committee Guests

Status: confirmed 2026-12-03 · Mode: interactive

## Problem

The Organising Committee agreed on 3 December 2026 that each member may bring five guests free, without naming them first.
The app issues a Ticket only against money: a Paystack payment, or a Rep's cash or transfer recorded as an Assisted Sale.
Issuing the guests as Squads would show ₦1,600,000 of sales that never happened on the dashboard and on a Rep's balance, and the totals kept after the 31 January deletion would carry it for good.

## Success criteria

- [ ] On `/admin/committee`, an Admin enters a committee member's name, phone and email and a number of guests (5 by default, 1 to 10), and one press issues that many ₦0 Guest Tickets named "<Member>'s Guest 1" upwards, each on the member's phone and email.
- [ ] Issuing changes no Rep's balance, no takings, and no Assisted Sale count; the dashboard shows the number of Committee Guests on its own line.
- [ ] Each Committee Guest takes a Place; when fewer Places are free than asked for, nothing is issued and the page says how many are free.
- [ ] Pressing the button twice, or resubmitting the form, issues the guests once.
- [ ] Issuing again for the same member (same phone) continues the numbering, so a second issue of 2 after 5 makes Guest 6 and Guest 7.
- [ ] Each Ticket is emailed to the member on its own, with a line asking them to forward it to one guest; the page has one "Send on WhatsApp" button per member whose message carries all of that member's Ticket links.
- [ ] A Free Workout Pass on the member's phone stays active and is not marked upgraded.
- [ ] People and the guest-list CSV show each one as "Committee Guest of <Member>".
- [ ] Only an Admin can open or post to `/admin/committee`; a Rep or Door Staff is refused.
- [ ] Live: 40 Committee Guests for the 8 members (Ada, Bimpe, Chidi, Efe, Opeyemi, Dayo, Femi, Gbenga) are issued and on the Door list by Friday 4 December 2026 at 12:00 Lagos.

## Non-goals

- Committee Guests naming themselves, or a self-serve link for committee members.
- Plus-Ones, Accommodation or Promoter Codes on a Committee Guest's Registration.
- Reps issuing Committee Guests.
- Changing the issued number after the fact other than by Cancellation of single Registrations.

## Terms

| Term | Meaning |
|---|---|
| Committee Guest | A person an Organising Committee member brings free, holding a Guest Ticket issued by an Admin at ₦0 and named after the member until renamed. |
| Committee Issue | One press of the issue button: a member, their phone and email, and how many Committee Guests it issued (a spec term, not in the glossary). |

(Committee Guest is recorded in `GLOSSARY.md`, which also widens Guest to include them.)

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
|---|---|---|---|---|---|
| Free Tickets exist | An Admin may issue ₦0 Guest Tickets for the Organising Committee's guests, kept out of every money figure | The committee agreed five free guests each; the books must say what happened | Record them as Squads and zero the balance with a Handover that never happened | user | 0008 |
| Storage | New table `committee_issues`, one row per issue; `registrations.committee_issue_id` links each Registration; `channel = 'assisted'`, `rep_id` the issuing Admin, `amount_due = 0`, `ticket_kobo = 0` | `ALTER TABLE ADD COLUMN` needs no rebuild of `registrations` two days before the event | A new `channel` value, which needs the table rebuilt (SQLite cannot change a CHECK) | user | 0008 |
| Payment method | Stored as `cash` at ₦0, because a CHECK requires `cash` or `transfer` on an assisted Registration; every screen says "Committee Guest" instead | Same rebuild cost | A new `payment_method` value | user | 0008 |
| Grouping | Not a Squad | A Squad carries a price, shares, refunds and its own totals | `squad_id` | user | |
| Numbering | Continues per member, matched on phone and name, across issues | The committee may ask for more | A fixed five | user | |
| Names | Renamed by an Admin until the Change Deadline, like any Ticket | The deadline rule stays one rule | An exception for Committee Guests | user | |
| Free Workout Pass | Issuing never upgrades a Free Workout Pass | Every Committee Guest is on the member's phone, not the guest's | The usual upgrade by phone | user | |
| Retention totals | One new column, `totals.committee_guests` | Kept apart from Assisted Sales | Counted as Assisted Sales | user | |

## Design

- **Migration `0024_committee_guests.sql`:** `committee_issues (id TEXT PRIMARY KEY, member_name, member_phone, member_email, guests INTEGER CHECK 1..10, issued_by REFERENCES staff, created_at)`; `ALTER TABLE registrations ADD COLUMN committee_issue_id TEXT REFERENCES committee_issues(id)`; `ALTER TABLE totals ADD COLUMN committee_guests INTEGER`.
- **`src/lib/committee/issue.ts` `issueCommitteeGuests(db, input, now)`:** one D1 batch. The `committee_issues` row inserts only if its id is new and the Places fit; the Registrations and Tickets insert only if that row was written by this batch; the audit log, Ticket emails and WhatsApp outbox rows follow. No price freeze, no Free Workout Pass upgrade. Returns `{ ok: true, issueId }`, `sold-out` with Places left, or `invalid` with fields. A replay of the same id returns the earlier result.
- **Readers kept clean of Committee Guests (`committee_issue_id IS NULL`):** the dashboard's Assisted Sale counts, the Rep's own sales list, the Handover sales count, and the retention Assisted counts. Amount sums need no change at ₦0, and still get the filter where they count rows.
- **Labels:** People (`listPeople`) and the guest-list CSV show "Committee Guest of <Member>"; the dashboard shows "Committee Guests: N".
- **Ticket email:** a Committee Guest's email names the member's guest and asks them to forward it to one guest.
- **Page `/admin/committee`:** the form, the list of issues by member with their Ticket links, and a "Send on WhatsApp" button per member.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| A reader still counts Committee Guests as sales | Worker tests on the dashboard, Rep sales, Handover and retention figures with a Committee Guest present |
| The member's Free Workout Pass is upgraded and the Door refuses it | Worker test: the pass stays active and `UPGRADED_TICKET_SQL` finds no Ticket |
| 40 emails hit the 100-a-day Resend limit | 14 sent on 3 December by 12:00; the outbox holds the rest for the next UTC day |
| Migration on production fails part-way | Additive only (`CREATE TABLE`, `ADD COLUMN`); run on staging first |
| Two Admins issue for the same member at the same moment, so two Tickets share a name such as "Ada's Guest 6" | Accepted: each Ticket still has its own code and admits one person, and an Admin can rename either before the Change Deadline |
| Built too late for the Door phones | Ship 3 December; issue on production by 12:00 on 4 December |

## Test plan

| Seam | What it proves | Fails on the old code |
|---|---|---|
| `issueCommitteeGuests` | ₦0 Registrations, names, numbering, Places refusal, replay, no pass upgrade, emails queued | Yes: the function does not exist |
| `getDashboard` | Committee Guests counted on their own line and not as Assisted Sales | Yes |
| `repBalances` / `listRepSales` | No balance and no sale for the issuing Admin | Yes |
| `listPeople`, guest-list CSV | "Committee Guest of <Member>" | Yes |
| Retention totals | `committee_guests` written, Assisted counts unchanged | Yes |
| e2e `admin-committee.spec.ts` | An Admin issues and sees the Tickets; a Rep is refused | Yes |

Real-environment check: run the migration and issue one member's guests on staging, see them on People and the Door list, then cancel them.

## Delivery

One PR: migration, issuing function, readers, page, email line, tests, ADR 0008 and glossary.
Then, on production, issue the 8 members' guests.

## Open questions

- None.
