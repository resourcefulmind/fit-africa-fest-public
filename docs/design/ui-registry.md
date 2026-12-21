# UI registry

The exact values Guest-facing components use, so a new one matches what exists. `DESIGN.md` holds the rules and `src/styles/tokens.css` the values; this file records how components apply them. Read it before building UI, and add an entry after.

### Register option card

File: `src/pages/register/index.astro` (`.opt`, `.opt-go`, `.opt-chosen`, `.opt-note`)
Last updated: 2 November 2026

| Property | Value |
| --- | --- |
| Background | `--color-card` (The Sweat); `--color-ink` (Sweat + Rave) |
| Border | `2px solid var(--color-line-on-paper)`; `--color-ink` on hover and when chosen |
| Border radius | none (square) |
| Text (primary) | `--color-ink` on the white card, `--color-card` on the ink card |
| Text (secondary) | `--color-muted-on-paper` / `--color-muted-on-ink`, 16px |
| Spacing | `padding: var(--space-5)`, `gap: var(--space-3)` |
| Action | `.opt-go`: 48px, `padding: 0 var(--space-5)`, weight heavy 16px; ink with neon label on the white card, neon with ink label on the ink card |
| Chosen | `.opt-chosen`: `padding: 6px 10px`, `inset 0 0 0 1.5px currentColor`, `--text-label`, semibold, `--tracking-label`, uppercase; neon on the ink card |
| Closed | `.opt-note`: plain text, semibold 16px, never a button |
| Hover state | border to `--color-ink`; `translateY(1px)` on press |
| Shadow | none (the chosen ring is an inset, not depth) |

**Pattern notes:** a card shows exactly one of three endings: the button (another way in), the Chosen tag (the way in already open below), or plain text (closed or not open yet). A button on a white card is the dark button; on ink it is neon.

### Phone order breakdown

File: `src/pages/register/index.astro` (`.sum`)
Last updated: 2 November 2026

| Property | Value |
| --- | --- |
| Background | none (on the page's `--color-paper`) |
| Border | `1.5px solid var(--color-ink)` on top; `1px solid var(--color-line-on-paper)` under each row |
| Border radius | none |
| Text (primary) | `--color-ink`; amounts in weight heavy |
| Text (secondary) | `.fine`: 13px, `--color-muted-on-paper`, line-height 1.45 |
| Spacing | `margin-top: var(--space-6)`; rows `padding: 10px 0`, `gap: var(--space-4)` |
| Total | `.to-pay`: `--text-lead`, no bottom rule |
| Visibility | below 900px only; the desktop stub carries the same rows |

**Pattern notes:** the same rows and labels as the desktop stub (Your ticket, Plus-One, Deluxe Suite, Service fee, To pay), so phone and desktop buyers see one breakdown before paying. The phone Pay bar's caption carries the fee ("Includes ₦… fee"), never a second statement of the price.

### Confirmation ticket card

File: `src/pages/register/done.astro` (`.ticket`, `.perf`, `.acts`, `.send-note`)
Last updated: 2 November 2026

| Property | Value |
| --- | --- |
| Background | `--color-neon` (Guest), `--color-electric-blue` (Plus-One) |
| Border | none |
| Border radius | none |
| Text (primary) | `--color-ink` on neon, `--color-card` on blue |
| Text (secondary) | `.send-note`: 15px, line-height 1.45, `max-width: 44ch` |
| Spacing | `padding: var(--space-5)`; actions `gap: var(--space-3)`, `margin-top: var(--space-4)` |
| Perforation | `.perf`: 20px tall, full-bleed (`margin-inline: calc(-1 * var(--space-5))`), `2px dashed currentColor` at 35% opacity, 20px notches in `--color-paper` |
| Actions | "Open ticket" (ink, neon label, 48px) beside a ghost WhatsApp button at the same 48px |
| Shadow | none (flat Ticket rule) |

**Pattern notes:** the card carries the Ticket's perforation so it reads as the Ticket it opens. A note about one card's action sits inside that card, under its buttons.

### Ticket and Sweat Pass page heading

File: `src/pages/t/[code].astro` (`h1`, `.cat`)
Last updated: 2 November 2026

| Property | Value |
| --- | --- |
| Size | `--text-headline`, Anton, uppercase |
| Measure | `max-width: 18ch`, `text-wrap: balance` |
| Leading | 0.94 (the headline token's 0.88 lets "(Morning Aerobics)" brackets touch) |
| Ticket gap | `.ticket` `margin-top: var(--space-6)` |
| Catalogue mark | `.cat`: desktop only, Anton 32px, `writing-mode: vertical-rl`, top right of the Ticket body, `aria-hidden` |

**Pattern notes:** the heading stays short enough that the QR and its short code fit a 390×844 screen without scrolling (measured: the code ends at 813px).

### Venue map

File: `src/components/site/VenueMap.astro`
Last updated: 2 November 2026

| Property | Value |
| --- | --- |
| Background | `--color-card` |
| Lines | `currentColor` from `--color-line-on-paper`; roads 10px, streets 4px at 60% |
| Pin | ink label with neon text, 13px heavy, `padding: 7px 11px`, 2px × 22px ink stem |
| Aspect | 4 / 3 |
| Accessibility | `aria-hidden`: decoration beside the address and the Google Maps button |

**Pattern notes:** one component on Home (Stay section) and the Stay page, so the two maps never drift apart.

### Keyboard focus ring

File: `src/styles/tokens.css`, `base.css`, `public.css` (lands with the focus-ring PR)
Last updated: 2 November 2026

| Property | Value |
| --- | --- |
| Ring | `outline` in `var(--focus-ring)`: 3px offset 3px on public pages, 2px offset 2px on `Base` pages |
| Default | `--focus-ring: var(--color-neon)` (on ink and blue) |
| Light surfaces | the surface sets `--focus-ring: var(--color-ink)`: `.light`, paper page bodies, Home's `.band` and `.offer`, the calendar card |

**Pattern notes:** set the ring on the surface the control sits on, not on the control: the ring is drawn outside the control, over that surface. An ink or blue panel on a paper page sets it back to neon.

### Footer

File: `src/components/site/Footer.astro` (`.perf`, `.top`, `.stub`, `.acct`, `.perf-cut`, `.base`)
Last updated: 3 November 2026

| Property | Value |
| --- | --- |
| Background | none (on the page's ink ground); the social stub is `--color-neon` with ink text, 8% ink mixed in while pressed |
| Border | top: `2px dashed` `--color-card` at `opacity: 0.35`, the Ticket perforation; between stub parts the same perforation with 20px ink notches; `.base` opens with a 1px `--color-line-on-ink` rule |
| Border radius | 0, every part scrolls with the page |
| Stub part | 84px tall, `var(--space-4) var(--space-5)` padding, glyph 28px, arrow 20px; parts side by side from 900px, stacked on a phone |
| Text (primary) | the lockup (icon 26px, Anton 20px, as the Operate headers); "Follow us" Anton 30px; the handle Bricolage 800 20px with its @ at 400; page links Bricolage 600 15px in `--color-card` |
| Text (secondary) | the brand line and the stub's line 16px `--color-muted-on-ink`; the platform name and the FAF-03 meta in `label` (12px 600 uppercase, 0.12em); FAF-03 in neon |
| Spacing | `.top` `var(--space-7)` (64px top from 900px), columns side by side from 1100px; on Home `margin-top: var(--space-10)` under the final call |
| Hit area | 44px for every link; stub parts 84px |
| Hover and focus | handle underlines 2px, arrow nudges 2px up and right (motion only under `prefers-reduced-motion: no-preference`); the stub sets `--focus-ring` to ink, drawn 8px inside the part |
| Source | Admin settings (`site_settings.instagram_handle`, `tiktok_handle`); an empty one is not shown |

**Pattern notes:** the footer is the page's tail torn off along the Ticket perforation, and the social stub is a neon wristband stub, the way the fabric Wristband's tail carries the same two accounts. The platforms' glyphs are one colour (Simple Icons, CC0), never their brand colours. No QR codes on screen: a visitor clicks, and the printed Wristbands already hand off to the phone. Links open the profile in a new tab, as the WhatsApp and Google Calendar links do. Printed material links to `/instagram` and `/tiktok`, never the profile itself, so a renamed account needs only an Admin edit.

