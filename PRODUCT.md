# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Astro on Cloudflare Workers (free plan), Cloudflare D1, and small scripts in Astro components for the interactive pieces (no UI framework). Decided in `docs/adr/0004-astro-on-cloudflare-free.md`.

## Users

- **Primary:** a member of either of two Lagos gyms, or a friend of one, who taps a link shared in a WhatsApp group. They are on a phone, often on patchy mobile data, deciding two things: whether ₦50,000 is worth it, and whether this site can be trusted with their money.
- **Guests at the gate:** a Guest or Plus-One opening their Ticket link on 5 December to show the QR code.
- **Committee members:** Admins, Reps and Door Staff using the same system on their phones (Operate surfaces, outside this brief's visual scope except for shared tokens).
- **Partners:** Sponsors and Vendors deciding whether to back the event.

## Product Purpose

Sell 200 Places to Fit Africa Fest, a one-day fitness festival on Saturday 5 December 2026 at Welcome Centre Hotels, Ikeja, Lagos: group workouts in the morning (format reference: Verve Life, at a smaller scale), a rave in the evening. Success is a stranger from a WhatsApp group registering and paying without needing anyone to vouch for the site, and every Guest walking in on the day with a Ticket that scans.

## Positioning

Made by the community: run by members of two gyms for their own people, under neither gym's name, and in its third year with a crowd that keeps coming back. A ₦50,000 Ticket includes a named Plus-One, and a hotel room is available at the venue.

## Operating Context

- Discovery happens in WhatsApp groups of both gyms; shared links must preview well there.
- Some buyers never touch the site: Reps sell to traders and shop owners in person and send their Ticket by WhatsApp.
- The Ticket page is used at a busy gate with poor signal.
- Two moods on one day: morning sweat and a rave at night.

## Capabilities and Constraints

- Pages in scope: Home (countdown to 5 December, hero video slot), Programme, Stay, Partners, FAQ, Terms and Privacy, Register, Your Ticket.
- Phone first at 390px, then desktop.
- Largest Contentful Paint under 2.5 seconds on a mid-range Android over mobile data.
- Every page carries its own Open Graph image and title for WhatsApp previews.
- Sponsors, Programme and FAQ are edited by Admins without a deploy.
- Domain terms are defined in `GLOSSARY.md`; the full spec is `docs/specs/fit-africa-fest.md`.
- Undecided: venue imagery, Programme times, sponsor list, Room price.

## Brand Commitments

- Name: **Fit Africa Fest** (never "Fit Fest Africa").
- The logo is FAF cut out of a neon wristband with a perforated "03" stub (`DESIGN.md`, Logo).
- Must never borrow, echo or reference either gym's branding.
- Voice: a warm Lagos crew. Talks like the friend who drags you to the 6am class and buys the first round: confident, plain English, the odd Lagos phrase, no forced slang, no hype-shouting.
- Aim higher than Verve Life, which is a format reference only.
- Rejected: the AI-generated crowded party-poster mockups made earlier; nothing carries over from them.

## Evidence on Hand

- Two previous editions happened as end-of-year gym parties; photos may exist but must be cleared of old-gym branding before use. None are in the repo yet.
- Workout imagery may use licensed stock photography (Unsplash, Pexels); it must not be presented as past Fit Africa Fest attendees. Night imagery should come from the two previous editions, cleared of old-gym branding.
- No testimonials, attendance figures beyond the 200-Place cap, press or sponsor logos are confirmed. Do not fabricate any.
- The hero video is being produced separately and does not exist yet.

## Product Principles

1. **Trust before hype.** A stranger must feel safe paying ₦50,000; clarity about price, what is included and who runs it beats excitement.
2. **One action per page.** Every public page leads to Register, except Partners (enquiry) and Your Ticket (show the QR).
3. **Built for the phone in a WhatsApp thread.** Fast on poor data, legible in sunlight at a gate, good in a link preview.
4. **Community, not a promoter.** It should feel made by people you train with, not sold to you by an agency.

## Accessibility & Inclusion

WCAG 2.2 AA with no serious violations on public pages. Buyers include people who are not comfortable online, so forms ask only for what is needed, in plain language, with large touch targets.
