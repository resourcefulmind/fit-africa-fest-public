# Thank-you Emails

Status: confirmed 2026-12-07 · Mode: interactive

## Problem

518 email addresses signed up for Fit Africa Fest on Saturday 5th December 2026, and the app has no way to thank them.
The approved copy in `docs/distribution/thank-you-emails.md` opens each email with that person's own Gate Time and Place in the Morning Line, or the minute they signed up, so it cannot go out as one message to everyone.
It must go out on Resend's free plan (100 emails a day, `RESEND_DAILY_LIMIT`), once per address, without holding back staff sign-in links.

## Success criteria

- [ ] **Send the test batch** on `/admin/thank-you` sends one email of each version to `hello@fitafricafest.com`, subjects marked `[Test ...]`, with made-up names and times so no attendee's details leave their own email: A, A with The Rave, A for a child, B, C, C for a child, C for a Ticket holder (7 emails).
- [ ] **Send to everyone** queues exactly one Thank-you Email per listed address (518 on 7 December 2026, provisional: recounted on the page when pressed), and pressing it again queues none.
- [ ] For 5 recipients picked at random, the Gate Time, Place in the Morning Line and sign-up time in their email match a direct D1 query of `checkins` and `sweat_passes`.
- [ ] The Mailing List line appears only in emails to addresses where someone is on the Mailing List.
- [ ] No more than 100 emails go out in any UTC day, a staff sign-in link still sends while Thank-you Emails are waiting, and all of them have gone within 6 days of the press.
- [ ] A reply to a Thank-you Email reaches `hello@fitafricafest.com`.
- [ ] Only an Admin can open or post to `/admin/thank-you`; a Rep or Door Staff is refused.

## Non-goals

- A paid Resend plan.
- Sending on WhatsApp (committee members forward the WhatsApp message by hand).
- A marketing list, unsubscribe handling, or tracking of opens and clicks.
- Anything about the next festival beyond the Mailing List line.
- Editing the email copy from the page; the copy lives in code, taken from the approved drafts.

## Terms

| Term | Meaning |
|---|---|
| Thank-you Email | The one email an email address gets after the festival: A if anyone at that address Arrived at The Sweat, B if they Arrived only at The Rave, C if nobody there Arrived. |
| Gate Time | The minute of a Holder's Check-in to a half of the day, in Lagos time. |
| Place in the Morning Line | Where a Holder's Check-in to The Sweat comes among all Check-ins to The Sweat, ordered by Gate Time. |

(All three are recorded in `GLOSSARY.md`.)

## Decisions

| Decision | Chosen | Why | Rejected alternative | Decided by | ADR |
|---|---|---|---|---|---|
| Shared addresses | One email per address, its version from the best attendance at the address (The Sweat, then The Rave only, then neither); the name from an adult Sweat Pass holder, then a Guest, then a Plus-One; an address where only children's Sweat Passes speak for it (two or more children and nobody else, or children who Arrived where no adult did) gets the child version naming every child ("Tobi and Ada"); one child's Sweat Pass alone at its address gets the adult wording, naming the person on the pass (8 December 2026: 112 of the 114 child-only addresses held one child's pass, 90% of child passes also ticked the Mailing List against 38% of adult passes, and 61 carried the named person's first name in the email, so most were adults who ticked the box for a child; a real parent reads their teenager's own minute, addressed to them) | Nobody gets two emails, and the best moment at the address is the one told | One email per Holder, which sends a Guest and their Plus-One on one address two emails | user | |
| Greeting name | The first word of the name as typed, with emoji of every kind dropped (a name of only emoji is greeted as typed); a first word typed all in lower case, or all in capitals of four letters or more, gets a capital at the start and after a hyphen or apostrophe ("Ade-Ola", "O'Neil", "Mama's"); shorter capitals are kept, because in the guest list they are initials ("IK", "AY", "ATL"), and so is any other spelling ("BigMaN", "Tèmi"); and Thank-you Emails only, so WhatsApp messages are unchanged (8 December 2026: 36 of 508 greetings change, such as "Hi OLADIPO," to "Hi Oladipo," and "Hi Its.sunny💕," to "Hi Its.sunny,") | People typed their own names, often in capitals or lower case; a greeting should read as written to them | Greeting everyone as typed, or rewriting nicknames, which are the person's own choice | user (lower case and the short-capitals rule proposed by the agent) | |
| Children with a parent | An adult's Email A adds "And thank you for bringing {children's names} with you." when children's Sweat Passes at the same address Arrived at The Sweat | The parent brought them; the email should say so | Leaving the children unmentioned | user | |
| Committee members | Addresses that are a Committee Issue's `member_email` are left out | Their Committee Guest Tickets would name them "Ada's Guest 1", and the email is signed by the committee | Sending with the member's name, which the data does not hold reliably | user | |
| Review before sending | The page lists every address with its name, version and times, each with a **Skip** box | Catches a shared address the rules get wrong, such as Bimpe's Squad of 4 on her email | Sending blind on the rules | user | |
| Once only | A new table `thank_you_emails` with the address as its primary key; a row is written at the press with the values it was sent with, or marked skipped | The database refuses a second email to an address, and the table is the record | A flag on each Ticket and Sweat Pass, which cannot express one email per address | user | |
| Daily limit | Thank-you Emails go after every other email and stop while 10 or fewer of the day's 100 are left (`THANK_YOU_EMAIL_RESERVE = 10`) | Sign-in links and any Ticket resend always get through; 90 a day still clears 518 in 6 days | Sharing the limit freely, which can lock staff out of signing in | user | |
| Drive link | Typed on the page and stored with each row; both buttons refuse, send nothing and say why until it starts with `https://drive.google.com/` | The link is not ready yet, and it must not be a typo | A setting on `/admin/settings`, one more place to look | user | |
| More folders | Every version carries "There are more photos and videos from the day in these two folders too:" under the button (in A and B, after the take-down offer, so its "one" still means a photo), with links to two more Google Drive folders from other members of the media team, fixed in the email (8 December 2026); the WhatsApp message to forward carries all three links | Three people shared photos and videos; one email per address still reaches all of them, and every address gets the same two links | A second and third field on the page stored with each row, or merging the folders into one | user | |
| Replies | `EmailMessage` gains an optional `replyTo`, sent as Resend's `reply_to`, set to `hello@fitafricafest.com` for Thank-you Emails only | Both the take-down offer and Keep the 5th ask people to reply; `tickets@` is not read | Replies to `tickets@` | user | |
| Consent | Thank-you Emails go to paid Registrations' Tickets and to Sweat Passes; cancelled and refunded people are left out; the Mailing List line only where someone at the address is on it | The Terms allow contact "about this year's Fit Africa Fest"; future editions are for the Mailing List only | Sending the Mailing List line to everyone | user | 0009 |
| Unscanned entries | Not handled: everyone who came was scanned at the gate (Opeyemi, 7 December 2026), so an address with no Check-in did not come | Email C can say "We missed you" safely | Softening Email C for people let in by hand | user | |
| Email C opening | Keeps the sign-up minute as its first line | Chosen by Opeyemi over opening with "We missed you" | Moving the minute lower | user | |
| Afterwards | `/admin/thank-you` stays as a read-only record of each address and whether its email was sent | A record of who was thanked, kept like the rest (ADR 0009) | Removing the page once sent | user | |

## Design

- **Migration `0025_thank_you_emails.sql`:** `thank_you_emails (email TEXT PRIMARY KEY, version TEXT CHECK IN ('A','B','C'), audience TEXT CHECK IN ('adult','child','ticket'), name TEXT, also_rave INTEGER, gate_at INTEGER, morning_place INTEGER, signed_up_at INTEGER, mailing_list INTEGER, drive_link TEXT, skipped INTEGER, queued_by REFERENCES staff(id), queued_at INTEGER)`; `ALTER TABLE outbox ADD COLUMN thank_you_email TEXT REFERENCES thank_you_emails(email)`. `children` holds the children's first names as a JSON array.
- **`src/lib/thank-you/recipients.ts` `thankYouRecipients(db)`:** one query over paid Registrations' Tickets (a Guest's address falls back to `registrations.guest_email`) and Sweat Passes, `active` or `upgraded`, grouped by lower-cased, trimmed address. Attendance per address comes from every code at it, so an Upgraded Sweat Pass's Check-in to The Sweat still counts. The email greets one person, and tells that person's own Gate Time and Place in the Morning Line, and The Rave only if they went (an Upgraded pass's Ticket counts as the same person); Place in the Morning Line ranks each code's first Check-in to The Sweat by `scanned_at`, then code. Ties between people at one address go by rank, then arrival or sign-up time, then name. Committee members' addresses are excluded. Returns the list the page shows and the press queues.
- **`src/lib/email/thank-you-email.ts`:** renders the subject, preview, HTML and text of each version and audience from the approved drafts, in the Ticket emails' look (`EMAIL_HEADER`, white card, black button). Times use the Lagos helpers ("7:43am", "Wednesday 26th November").
- **`src/lib/thank-you/send.ts`:** `sendThankYouTestBatch` sends the 7 versions straight to `hello@` through `sendEmail` (no outbox rows). `queueThankYouEmails(db, { driveLink, skip, adminId }, now)` writes, in one D1 batch, a `thank_you_emails` row per listed address (`INSERT ... ON CONFLICT DO NOTHING`), and an outbox row with template `thank_you` for each row it just wrote that is not skipped. There is no audit log line: `audit_log.subject_type` would need a table rebuild for a new subject, and each row's `queued_by` and `queued_at` already record who pressed Send and when.
- **Drain (`src/lib/outbox/email.ts`):** `thank_you` joins the templates; it sorts after `sweat_pass`; its cap is `limit - THANK_YOU_EMAIL_RESERVE`; when only the reserve is left it waits for tomorrow like a Sweat Pass. It sends from the stored row, so later data changes do not alter a queued email. One Idempotency-Key per row, as today.
- **Page `/admin/thank-you`:** the counts by version, the Drive link field, the list with Skip boxes, **Send the test batch** and **Send to everyone**, which also needs "I have read the test batch on my phone" ticked. After the press it shows each address as waiting, sent, failed or skipped, with the totals.

## Risks and safeguards

| Risk | Safeguard |
|---|---|
| A person gets two emails | Primary key on the address; the second press inserts nothing; tested |
| The wrong name or version on a shared address | The list on the page with Skip boxes, read before the press |
| Staff cannot sign in during the 6 days | The 10-place reserve; tested with a full day |
| The Drive link is wrong or private | Prefix check on the page; the test batch first; open it on a phone not signed in to Google, and the two more folders (fixed in the email) opened signed out before the send |
| A wrong time zone or place | Lagos helpers and a test on known check-ins; the 5-person spot check against D1 |
| Resend counts more than the app does | The drain's existing `daily_quota_exceeded` handling moves the rest to tomorrow |
| Someone who asked to be deleted is emailed | None known on 7 December 2026; the Skip box covers a late request |

## Test plan

| Seam | What it proves | Fails on the old code |
|---|---|---|
| `thankYouRecipients` | Versions A, B, C; one address per shared email with the right name; a tidy greeting name (case set, emoji dropped); children named together; a single child's pass alone at its address written to as the person it names; an adult's Email A naming the children who Arrived with them; committee addresses excluded; cancelled Registrations excluded; Place in the Morning Line order; an Upgraded pass's Check-in counted | Yes: does not exist |
| `thankYouEmail` | Each version and audience carries its values, the Drive link, the two more folders under the button, the Mailing List line only when set, and no em-dash | Yes: does not exist |
| `queueThankYouEmails` | One row per address; a second call queues none; skipped addresses get no outbox row | Yes: does not exist |
| `drainEmailOutbox` | Thank-you Emails go after other emails, keep 10 places a day, and are sent with `reply_to` | Yes: the drain ignores `thank_you` |
| Resend sender | `replyTo` becomes `reply_to` in the request body | Yes: no reply-to field |
| e2e `/admin/thank-you` | An Admin sees the list and buttons; a Rep is refused | Yes: no page |

Real-environment checks: on staging, seed a few Holders and Check-ins, press both buttons with a test Drive link, and check the page lists them as Waiting (staging leaves `SITE_URL` empty, so its minute job sends no outbox email; the drain is proven by its tests); on production, send the test batch and read all 7 on a phone before **Send to everyone**, then run the 5-person spot check.

## Delivery

One PR, three tracer bullets in order:

1. **The list:** migration, `thankYouRecipients`, and the read-only page showing counts and the list. Verifiable against production counts (518).
2. **The test batch:** `thankYouEmail`, `replyTo` in the sender, and **Send the test batch**. Verifiable by reading the 7 emails.
3. **The send:** `queueThankYouEmails`, the drain change, **Send to everyone** and the after-send status. Verifiable on staging.

Nothing blocks the merge; the Drive link blocks only pressing the buttons.

## Open questions

- The Google Drive link to the photos and videos: Opeyemi, when it is ready.
