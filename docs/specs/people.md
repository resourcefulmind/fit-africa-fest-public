# People

Status: confirmed 2026-12-01 · Mode: interactive

Part of `docs/specs/fit-africa-fest.md`; terms are in `GLOSSARY.md` (Holder, Expected, Arrived).

## Problem

An Admin sees Ticket holders on Guests, but Sweat Pass holders only as a dashboard count and a separate CSV, so nobody can see in one place the 311 Holders Expected at The Sweat (on 1 December 2026). After Saturday 5 December nobody can see who Arrived at The Sweat or The Rave either, because Check-ins are stored by code and no Admin screen ties them to a name.

## Success criteria

- [ ] `/admin/people` lists every Holder once: each Ticket of a paid Registration and each Sweat Pass not upgraded, labelled Guest, Plus-One or Free Workout Pass, with a Guest's Squad name beside them and "Under 18" on a minor's pass; on 1 December 2026 data it shows 311.
- [ ] The Admin dashboard shows "Morning Workout expected" with the same total, split into Tickets and Free Workout Passes.
- [ ] A Holder who Upgraded appears once, on their Ticket's row, marked "was a Free Workout Pass".
- [ ] Search by name, a whole phone in any form, or the last 4 digits of a phone, and a filter of Everyone, Tickets and Free Workout Passes whose counts add up to Everyone.
- [ ] One CSV (`/admin/people.csv`) holds the same rows with a Type column and each Holder's Check-in time to the Morning Workout and The Rave, formula-safe as `guests.csv` is.
- [ ] In a Door drill on staging, a Ticket and a Sweat Pass checked in to the morning and the Ticket checked in at night show those times on their rows, and the dashboard shows Expected against Arrived for Free Workout Passes in the morning, Tickets in the morning and Tickets at night.
- [ ] "Guests" in the Admin menu becomes "People"; `/admin/guests` forwards to `/admin/people?type=tickets`; every Ticket row opens its existing `/admin/guests/<id>` page.
- [ ] Places, Online Takings, Rep balances, refunds and the Door list are unchanged: no migration, no file under `src/lib/door`, `src/lib/sales`, `src/lib/online` or `src/lib/handovers` changes, and their tests pass unedited.
- [ ] `/admin/people` renders with 800 Holders on staging without a Worker CPU-limit error (*provisional*: measured in the staging load check).
- [ ] Live in production by Friday 4 December 2026 at 18:00 Lagos time.

## Non-goals

- Correcting, resending or cancelling Sweat Passes, and unfinished payments: the Leads desk.
- Follow-up lists after the event (for example, Arrived at The Sweat with no Ticket).
- Any change to the Door, to how Tickets and Sweat Passes are stored (ADR 0005), or to the 31 January 2027 deletion.
- A detail page for a Sweat Pass.
- Access for Reps or Door Staff: Admins only, by the existing `/admin` guard.
- Removing `guests.csv`, `rooms.csv` or `sweat-passes.csv`.

## Terms

| Term | Meaning |
|---|---|
| Holder | One named person who holds a Ticket, or a Sweat Pass that has not been upgraded; a person who Upgraded is one Holder, of their Ticket. |
| Expected | The Holders entitled to enter a half of the day: at The Sweat, every Ticket holder and every Sweat Pass holder; at The Rave, every Ticket holder. |
| Arrived | A Holder with a Check-in to that half of the day; a Holder who Upgraded after a Check-in to The Sweat with their Sweat Pass has arrived at The Sweat. |

A Squad member is a Guest and is shown as one, with the Squad's name.

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
|---|---|---|---|---|---|
| Scope | One list of Holders with who Arrived, and Expected against Arrived on the dashboard | Answers who is coming and who came, from data already stored | List only (no record of who came); full Leads desk (several PRs, too close to the day) | user | |
| Storage | Read-only over `tickets`, `registrations`, `squads`, `sweat_passes` and `checkins`, joined as `src/lib/door/list.ts` does | ADR 0005 keeps every money and Place query as tested | A combined table or a view in a migration | user | 0005 |
| Word for one row | Holder | Says why they count; "attendee" is on the glossary's avoid list and "Guest" means someone who paid | Person; Entrant | user | |
| Expected and Arrived | As in Terms; Plus-Ones count in both halves | A Plus-One's Ticket admits them to both | Counting Guests only | user | |
| Guests page | People replaces it in the menu; `/admin/guests` forwards to the Tickets filter; Ticket rows keep the Guest page | One list to keep current | Keeping both pages | user | |
| Upgraded Holder | One row, on the Ticket, marked "was a Free Workout Pass"; its Morning Workout time is the earlier of the Ticket's and the Sweat Pass's Check-in | One person counted once, matching the Door's "Upgraded: scan their Ticket" | Two rows | agent | |
| Arrived shown as | The Lagos time of the Check-in (07:12), or "not yet"; the times appear once any Holder has Arrived (a Check-in of a cancelled Ticket does not count) | A time answers "when" as well as "whether", and hides empty columns before the day | Ticks only | agent | |
| Conflicts | Arrived reads `checkins` only, which keeps the earliest per code and half | A Conflict is the same person scanned twice, not a second arrival | Counting Conflicts | agent | |
| Sweat Pass rows | Name, Free Workout Pass, Under 18 when a minor, last 4 digits of the phone in the list; full phone and email in the CSV only; not a link | Matches Guests, which shows contact details only on the detail page; a pass has no detail page in this work | Showing full phone on the list | agent | |
| CSV | `/admin/people.csv`: Name, Type, Under 18, Squad, Registered by, Phone, Email, Mailing List, Was a Free Workout Pass, Morning Workout check-in (Lagos time), The Rave check-in (Lagos time); UTF-8 with BOM, CRLF, `csvCell` and `sheetPhone` reused | Same safety and spreadsheet behaviour as `guests.csv` | A new CSV writer | agent | |
| Filter and search | Query parameters (`type`, `q`) read on the server, as Guests does | No script, works on a slow phone | Filtering in the browser | agent | |
| Delivery | Two PRs: the list, then Arrived | The list is useful on Wednesday; Arrived can be drilled on staging on Thursday | One PR | agent | |

## Design

**`src/lib/admin/people.ts`** (new). `listPeople(db)` returns `Holder[]`, sorted by name, each a Plus-One straight after their Guest as `listGuests` does:

```ts
interface Holder {
	kind: "guest" | "plus_one" | "sweat";
	name: string;
	registrationId: string | null; // null for a Sweat Pass
	guestName: string | null;      // a Plus-One's Guest
	squad: { id: string; name: string } | null;
	minor: boolean;
	phone: string | null;
	email: string | null;
	mailingList: boolean;
	wasSweatPass: boolean;
	arrivedSweatAt: number | null;
	arrivedRaveAt: number | null;
}
```

One `db.batch` reads: Tickets of `paid` Registrations with Squad, Mailing List as `listGuests` computes it, their `checkins`, and the earliest `sweat` Check-in of any upgraded Sweat Pass whose `UPGRADED_TICKET_SQL` is that Ticket; then Sweat Passes where `UPGRADED_TICKET_SQL` is null, with their `sweat` Check-in. `peopleCsv(db)` writes the CSV. `EXPECTED_SQL` counts Ticket holders and Sweat Pass holders by the same rules, as one statement in the dashboard's batch, so the dashboard never loads every row; a test holds it equal to the list. The page counts its filters from the rows it already has. Arrived per half (PR 2) is added to `EXPECTED_SQL` the same way.

**`src/pages/admin/people.astro`** (new) renders the list with the filter, search and counts. **`src/pages/admin/people.csv.ts`** (new) serves the CSV with the same headers as `guests.csv.ts`. **`src/pages/admin/guests/index.astro`** becomes a 301 to `/admin/people?type=tickets`, keeping `q`. **`src/lib/admin/menu.ts`**: "Guests" becomes "People" at `/admin/people`, stays current on a Guest page, and the downloads gain "People (CSV)"; the Guest page links back to `/admin/people?type=tickets`. The page header also names the Rave count, and the dashboard line is hidden once personal data is deleted (31 January).

**Dashboard** (`src/lib/admin/dashboard.ts`, `src/pages/admin/index.astro`): one more statement in the existing batch for the Expected counts; the Arrived lines read the same counts once any Holder has Arrived. The existing Sweat Pass and Check-in lines stay.

**Failure modes.** A cancelled or unpaid Registration is not a Holder (the Door still shows it as cancelled). A Sweat Pass held by someone whose Ticket was bought with a different phone stays a separate Holder, as at the Door.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| The page passes the free plan's Worker CPU limit as the list grows (about 20 times Guests today) | Staging load check with 800 Holders before release; if it fails, render 100 rows at a time with a "Show more" link and keep the CSV whole |
| A Ticket holder also has an active Sweat Pass under another phone and is counted twice | Measured 0 on 1 December (by phone, email and name); the same query is rerun on Friday 4 December and the count reported to Opeyemi; accepted otherwise, as the Door treats them the same way |
| Old links and bookmarks to Guests break | `/admin/guests` forwards with its search; `/admin/guests/<id>` is unchanged |
| A change leaks into money, Places or the Door | No migration; the diff touches none of `src/lib/door`, `src/lib/sales`, `src/lib/online`, `src/lib/handovers`; their tests pass unedited |
| Minors' guardians' contact details spread further | Admin only; the same data `sweat-passes.csv` already serves; the list shows only the last 4 digits |
| An Admin changes an upgraded Ticket's phone, or cancels it, so the Upgrade rule (`UPGRADED_TICKET_SQL`, matched by phone) no longer finds it: the person shows twice (the dashboard's "upgraded" count and the pass CSV follow the same rule since the Door-rule count fix) | Accepted for this work: People uses the Door's own rule so the list and the gate always agree, and changing the Door four days out is a non-goal; measured 0 cases on 1 December, rerun with the duplicates query on Friday 4 December; the shared rule is its own issue |
| Not live before the day | The list ships first (Wednesday 2 December); Arrived second (Thursday 3 December); Friday 18:00 is the cut-off for either |

## Test plan

| Seam | What it proves | Fails on the old code |
|---|---|---|
| `listPeople` (`test/worker/people.test.ts`) | A paid Guest, Plus-One and Squad Guest appear; a cancelled, held or expired Registration does not; an active adult and a minor Sweat Pass appear; an upgraded pass appears once, on its Ticket, with the pass's earlier morning Check-in | Yes: no Holder list exists |
| `EXPECTED_SQL` (same file) | Ticket holders plus Free Workout Pass holders equal the list; Expected and Arrived per half match the seeded Check-ins (PR 2); a Conflict adds nothing | Yes |
| `peopleCsv` (same file) | Header and columns, BOM and CRLF, a `=HYPERLINK` name kept as text, Lagos check-in times | Yes |
| Dashboard (`test/worker/dashboard.test.ts`, added cases) | "Morning Workout expected" total and split; Arrived lines only once a Holder has Arrived (a cancelled Ticket's Check-in does not count) | Yes |
| Existing `guest-list`, `door`, `door-sync`, `sweat-upgrade`, `dashboard` tests, unedited (the `dashboard` setup also clears Sweat Passes, which its new case seeds) | Nothing outside this work changed | No (must stay green) |
| E2E `test/e2e/admin-people.spec.ts` (on a fresh database) | Menu says People; filter and search by last 4; a Ticket row opens its Guest page; `/admin/guests` forwards; the CSV downloads | Yes |

Real-environment checks:
- **Staging load check**: seed 800 Holders on staging, open `/admin/people` and each filter, download the CSV; no error 1102 and no Worker CPU warning in the Cloudflare dashboard.
- **Staging Door drill**: check in one Ticket and one Sweat Pass in the morning and the Ticket at night (setting the Door phone's clock), and see the times on People and the Arrived lines on the dashboard.
- **Production read**: after release, People shows the Holder count the database query gives that day.

## Delivery

1. **People list** (PR 1, by Wednesday 2 December): `listPeople`, `EXPECTED_SQL` for Expected, the page with filter and search, the CSV without check-in columns, the menu change and forward, the dashboard's "Morning Workout expected". Blocked by: nothing. Demonstrable on production data at once.
2. **Arrived** (PR 2, by Thursday 3 December): Check-in times on rows and in the CSV, the upgraded pass's morning Check-in, the dashboard's Expected against Arrived as two lines ("Arrived at the Morning Workout: …" and "Arrived at The Rave: …"), the staging Door drill. Blocked by: 1.

## Open questions

- None.
