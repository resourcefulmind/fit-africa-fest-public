---
status: accepted
---

# Attendee details are kept after the festival

The spec promised that at midnight in Lagos on 31 January 2027 everyone not on the Mailing List would be deleted, keeping only totals; after the festival on Saturday 5th December 2026 the Organising Committee decided to keep everything the deletion would have cleared instead (Guests, Plus-Ones, Free Workout Pass holders, Squads, Committee Issues, Handovers, partner enquiries, payments and payment attempts, Check-ins and conflicts, WhatsApp replies and the audit entries about people), told attendees, and changed Terms and Privacy to say so.
The people who came want to stay part of Fit Africa Fest, and the records also back the income reconciliation, which still had open questions when the deletion was removed.
The Mailing List keeps its meaning: it decides who is told about future editions, and nobody else is contacted.
Terms and Privacy states the period: as long as the Organising Committee runs Fit Africa Fest, or until the person asks for deletion.
Anyone can still ask to see, correct or delete their details by email, and the committee handles each request by hand, across every kind of record listed above.

## Consequences

- The deletion (`src/lib/retention.ts`), its staging drill (`RETENTION_AT`) and the Admin Home panel that showed the kept totals are gone; the minute job no longer deletes anyone.
- The `totals` and `mailing_list` tables and the Promoter `final_*` columns stay in the schema, empty, because dropping them needs a migration for no gain; nothing writes or reads them.
- The Squads, Promoter Codes, Free Workout Pass and Committee Guests specs still describe the deletion as it was built; this ADR overrides them.
