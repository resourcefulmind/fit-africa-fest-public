---
name: Fit Africa Fest
description: Workout by day, rave by night; one neon wristband carries every fact.
colors:
  ink: "#0b0c0e"
  paper: "#f3f3ef"
  card: "#ffffff"
  neon: "#e6ff3a"
  electric-blue: "#1f2cff"
  muted-on-paper: "#5d6066"
  muted-on-ink: "#a9abb1"
  line-on-paper: "rgba(11,12,14,.2)"
  line-on-ink: "rgba(255,255,255,.16)"
  field-stroke-on-ink: "rgba(255,255,255,.4)"
  glass-tint: "rgba(18,19,22,.8)"
  glass-tint-on-light: "rgba(14,15,18,.8)"
typography:
  display-final:
    fontFamily: "Anton, Impact, sans-serif"
    fontSize: "clamp(64px, 12vw, 200px)"
    fontWeight: 400
    lineHeight: 0.9
    letterSpacing: "-0.005em"
  display:
    fontFamily: "Anton, Impact, sans-serif"
    fontSize: "clamp(52px, 8vw, 120px)"
    fontWeight: 400
    lineHeight: 0.9
    letterSpacing: "-0.005em"
  display-hero:
    fontFamily: "Anton, Impact, sans-serif"
    fontSize: "clamp(40px, 7.4vw, 108px)"
    fontWeight: 400
    lineHeight: 0.9
    letterSpacing: "-0.005em"
  headline:
    fontFamily: "Anton, Impact, sans-serif"
    fontSize: "clamp(44px, 7.2vw, 92px)"
    fontWeight: 400
    lineHeight: 0.88
    letterSpacing: "-0.005em"
  title:
    fontFamily: "Anton, Impact, sans-serif"
    fontSize: "clamp(30px, 4.2vw, 58px)"
    fontWeight: 400
    lineHeight: 0.95
  numeral:
    fontFamily: "Anton, Impact, sans-serif"
    fontSize: "40px"
    fontWeight: 400
    lineHeight: 1
  lead:
    fontFamily: "Bricolage Grotesque, sans-serif"
    fontSize: "clamp(18px, 1.6vw, 21px)"
    fontWeight: 400
    lineHeight: 1.5
  body:
    fontFamily: "Bricolage Grotesque, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  button:
    fontFamily: "Bricolage Grotesque, sans-serif"
    fontSize: "17px"
    fontWeight: 800
    lineHeight: 1
  field-label:
    fontFamily: "Bricolage Grotesque, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.5
  label:
    fontFamily: "Bricolage Grotesque, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.12em"
rounded:
  none: "0px"
  field: "2px"
  control: "12px"
  float: "18px"
  circle: "50%"
spacing:
  s1: "4px"
  s2: "8px"
  s3: "12px"
  s4: "16px"
  s5: "24px"
  s6: "32px"
  s7: "48px"
  s8: "64px"
  s9: "96px"
  s10: "128px"
  pad-phone: "20px"
  pad-desktop: "48px"
components:
  button-primary:
    backgroundColor: "{colors.neon}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    height: "56px"
    padding: "0 24px"
  button-dark:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.neon}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    height: "56px"
    padding: "0 24px"
  button-ghost:
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    height: "56px"
    padding: "0 24px"
  button-float:
    backgroundColor: "{colors.neon}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    height: "48px"
    padding: "0 24px"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    height: "56px"
    padding: "0 16px"
  nav-pill:
    backgroundColor: "{colors.glass-tint}"
    textColor: "{colors.card}"
    rounded: "{rounded.float}"
    padding: "9px 9px 9px 22px"
  action-bar:
    backgroundColor: "{colors.glass-tint}"
    textColor: "{colors.card}"
    rounded: "{rounded.float}"
    padding: "10px 10px 10px 16px"
  action-bar-on-light:
    backgroundColor: "{colors.glass-tint-on-light}"
    textColor: "{colors.card}"
    rounded: "{rounded.float}"
    padding: "12px 12px 12px 16px"
  band:
    backgroundColor: "{colors.neon}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "22px 48px"
  ticket-guest:
    backgroundColor: "{colors.neon}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "32px"
  ticket-plus-one:
    backgroundColor: "{colors.electric-blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    padding: "32px"
  wristband-workout:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    height: "20mm"
    width: "350mm"
  wristband-guest:
    backgroundColor: "{colors.neon}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    height: "20mm"
    width: "350mm"
  wristband-plus-one:
    backgroundColor: "{colors.electric-blue}"
    textColor: "{colors.card}"
    rounded: "{rounded.none}"
    height: "20mm"
    width: "350mm"
---

# Design System: Fit Africa Fest

## Overview

**Creative North Star: "The Day-and-Night Wristband"**

Fit Africa Fest is the whole day on one screen: morning sweat in black and white, a rave at night in full colour, split on one diagonal and held together by the neon wristband you wear at the gate. The ground is near-black ink; light paper appears only where a visitor settles in to read (the Programme, Stay, Questions and the Register form). Every hard fact (date, venue, catalogue mark, inclusions, countdown, price) lives on a flat neon band laid out in Neo City-style columns, so the facts read like printed festival merchandise rather than a promoter's poster.

Density is low and confident: tall condensed Anton caps for the few things that must be shouted, Bricolage Grotesque for everything a person reads, fills in or taps. Surfaces are flat and square-edged; the only material effect is liquid glass on controls that float above the page. Motion is one signature opening and functional feedback, nothing ambient.

Stock photos in the current build are Unsplash placeholders; real edition night photos and a pre-launch workout shoot replace them, and the day photo always renders in monochrome while the night stays in colour.

**Key Characteristics:**
- Ink ground, paper for calm reading, one neon band carrying the facts.
- Neon is the brand and the Guest; electric blue is the Plus-One and nothing else.
- Anton for display caps and numerals, Bricolage Grotesque for every fact, form and button.
- Day (monochrome) and night (colour) photographs meet on a diagonal with no seam line.
- Square, flat content; liquid glass only on floating controls.
- One signature opening motion plus functional micro-interactions, all off under reduced motion.

## Colors

A black-and-paper system with two wristband colours that mean something: neon for the brand and the Guest, electric blue for the Plus-One.

### Primary
- **Wristband Neon** (`neon`): the brand colour and the Guest's colour. Fills the hero band, the offer section, the Guest Ticket, primary buttons and the input focus ring; always carries ink text. On ink it also works as a text colour (the dark button's label, the catalogue mark in headers, the "50 days." emphasis, focus outlines on dark ground).

### Secondary
- **Plus-One Electric Blue** (`electric-blue`): marks the Plus-One only, always with white text: the Plus-One Ticket, the blue wristband swatch in the offer and on Register. It never decorates, never fills a button, never appears where no Plus-One is meant.

### Neutral
- **Lagos Night Ink** (`ink`): the page ground, all text on light and neon surfaces, the dark button, rules and section borders.
- **Paper** (`paper`): the calm reading ground for Programme, Stay, Questions and the Register page.
- **Card White** (`card`): input fields on paper, the QR code's quiet zone, white text on ink and blue.
- **Muted on Paper** (`muted-on-paper`): secondary copy, field hints, step numbers and timetable labels on paper (5.7:1).
- **Muted on Ink** (`muted-on-ink`): secondary copy and labels on ink (8.5:1).
- **Hairlines** (`line-on-paper`, `line-on-ink`): 1px row dividers in lists, FAQ and the partner grid; section-opening rules are 2px solid ink.
- **Glass Tint** (`glass-tint`): the translucent fill of floating controls over photos and dark grounds (see Elevation).
- **Glass Tint on Light** (`glass-tint-on-light`): the denser fill of floating controls over light paper sections, so their white text keeps AA contrast (see Elevation).

### Named Rules
**The Wristband Colour Rule.** Neon means the brand and the Guest; electric blue means the Plus-One; no other hue enters the interface.

**The Ink-On-Neon Rule.** Every neon surface carries ink text, and every blue surface carries white text; neon text appears only on ink.

**The Paper Is For Reading Rule.** Paper sections are where the visitor slows down to read or fill in a form; the hero, the night and the final call stay on ink.

## Typography

**Display Font:** Anton (with Impact, sans-serif)
**Body Font:** Bricolage Grotesque (with sans-serif), weights 400, 500, 600, 800, optical sizing on

**Character:** Anton is the festival poster shout, condensed caps stacked tight like a printed wristband; Bricolage Grotesque is the friendly crew member explaining exactly what you get.

### Hierarchy
- **Display Final** (Anton 400, `display-final`): the closing "200 places. 50 days." call on Home only.
- **Display** (Anton 400, `display`): section titles ("Programme", "The after party", "Accommodation", "Questions").
- **Display Hero** (Anton 400, `display-hero`): the two hero lines, "Workout by day." bottom-left and "Rave by night." bottom-right, two lines each.
- **Headline** (Anton 400, `headline`): the single title of an Operate page (Register, Your Ticket).
- **Title** (Anton 400, `title`): timetable rows, offer column heads (44px), form step heads (30px), Ticket kind ("Guest", "Plus-One", 64px).
- **Numeral** (Anton 400, `numeral`): prices (24px in action bars to 56px in the offer), the countdown (38px phone, 96px desktop) and the vertical FAF-03 catalogue mark.
- **Lead** (Bricolage 400, `lead`): section introductions, capped at 46ch.
- **Body** (Bricolage 400, `body`): all running copy; FAQ answers at 17px capped at 60ch.
- **Button** (Bricolage 800, `button`): every button label, sentence case.
- **Field label** (Bricolage 600, `field-label`): form labels above inputs; optional markers in 400 muted.
- **Label** (Bricolage 600, `label`, uppercase): band facts, timetable times, fact terms (`dt`), header meta; 11px to 13px depending on context, letter-spaced 0.04em to 0.12em.

### Named Rules
**The Caps Are Anton Rule.** Anton is always uppercase and only for display lines, Ticket kinds, prices, the countdown and the catalogue mark; it never sets a sentence a person has to read.

**The Bricolage Speaks Rule.** Every fact, form field, label and button is Bricolage Grotesque; buttons are 800 weight, sentence case, and the primary action always reads "Sign up free".

## Layout

Phone first at 390px with a 20px side pad; every page switches to its desktop layout at one 900px breakpoint, where Home opens to a 48px pad and a 1240px max container (Operate pages use a 1200px or 1080px container). Smaller component-level steps inside the Register form (two-column fields from 620px, side-headed steps from 720px) adapt fields, not page layout. Spacing runs on an 8-based scale (`s1` 4px to `s10` 128px); sections breathe at 96px on phone and 128px on desktop, section heads sit 48px above their content.

The Home first viewport is two tall photographs on a diagonal (day left, monochrome; night right, colour), 480px tall on phone and the viewport less 290px (minimum 520px) on desktop, with the full-width neon band directly beneath. On phone the band keeps the stacked wordmark, the four numbered inclusions set vertically, the vertical FAF-03 and the countdown, with date, venue and barcode in a footer row, and the price and primary button sit in an ink strip under it; on desktop the band becomes six columns ending with barcode, price and the dark button.

Content uses rules, not boxes: lists, timetables and FAQ are full-width rows divided by hairlines under a 2px ink opening rule. Two-column splits (night image and copy, Stay copy and map, Register form and ticket stub) collapse to one column on phone.

**The Diagonal Rule.** Day and night meet on one diagonal, leaning so the day panel is wider at the top; the two clip paths overlap by a fraction so no seam line, gap or stroke ever shows.

## Elevation & Depth

The system is flat: content sits on ink, paper or neon with no shadow, and depth comes from colour blocks, the diagonal photo split and 2px rules. The one material is liquid glass, used only on controls that float above the scroll.

### Shadow Vocabulary
- **Liquid glass** (`background: glass-tint` over photos and ink, `glass-tint-on-light` over paper; `backdrop-filter: blur(22px) saturate(170%); border: 1px solid rgba(255,255,255,.14); box-shadow: inset 0 1px 0 rgba(255,255,255,.22), inset 0 -1px 0 rgba(255,255,255,.06), 0 10px 30px rgba(0,0,0,.28)`): the nav pill and the phone action bars only. Falls back to a solid `rgba(18,19,22,.94)` fill where backdrop blur is unsupported, and to `rgba(18,19,22,.96)` with no blur under `prefers-reduced-transparency: reduce`.
- **Switch knob** (`box-shadow: 0 1px 3px rgba(0,0,0,.25)`): the toggle thumb only, so it reads as a physical control.

### Named Rules
**The Glass Floats Rule.** Liquid glass is reserved for fixed controls floating over content (nav pill, phone action bars) and always ships its solid fallback; it never touches a section, a card or a Ticket.

**The Glass Reads On Its Ground Rule.** Glass uses an 80% tint over photos and ink as well as over light paper, so white and muted text stays at AA contrast whatever scrolls beneath; the 55% tint it replaced let pale photos and paper sections under the nav pull the wordmark, links and the phone bar caption below AA.

**The Flat Ticket Rule.** Tickets, the band and all content stay solid and flat: no shadow, no blur, no gradient.

## Shapes

Content is square: buttons, the band, Tickets, offer columns, image frames and map pins have no radius. Inputs and checkboxes take a barely-there 2px corner. Only floating controls round off: the nav pill and action bars at 16px to 18px, their inner buttons at 10px to 12px, so anything rounded reads as "floating over the page". The play button is a full circle and the switch track is a 30px-high capsule, both functional controls.

Tickets borrow wristband and stub geometry: a dashed perforation line with semicircular notches cut from the page colour, running across the Ticket on phone and down it on desktop. The band uses 1.5px ink boxes around its date tags and a 1.5px ink rule above its phone footer.

**The Square Content Rule.** If it scrolls with the page it has square corners; radius above 2px belongs to floating controls and switches only.

## Components

### Logo
F A F cut out of a neon wristband whose ends lean on the hero diagonal, with a dashed perforation, two semicircular notches and "03" on the stub, so the logo reads as the admission wristband and Ticket a Guest holds. The letters are drawn, not typed, in `scripts/logo.mjs`, and every logo file comes from that script (`npm run logo`); the print, sticker, lockup and WhatsApp files are in `brand/`.
- **Mark:** the full wristband, for share cards, stickers, sponsor decks and print; never narrower than 120px on screen or 40mm in print, below which the icon takes over.
- **Icon:** the A alone in a short notched band, for the nav, the Operate headers, the browser tab, the home-screen icon, the email header and the WhatsApp picture; never smaller than 16px. Its A is a little heavier than the mark's so it holds at that size.
- **Lockup:** the icon left of the Anton wordmark "Fit Africa Fest", the icon 1.3 times the type size (22px with 17px in the nav, 26px with 20px in the Operate headers and the email header, stepping down to 22px with 17px below 380px and 21px with 16px below 340px), 6px apart at the box so the leaning edge sits about 10px from the type. Sponsors get `lockup-horizontal-*` and `lockup-stacked-*` with clear space built in, `lockup-*-tile.png` on an ink ground for slides, and `logo-use.png`, a one-page guide.
- **Colour:** one ink, with the ground showing through the letters: neon on ink and on dark photographs; ink on paper, white and the Guest's neon wristband; white on the Plus-One's blue wristband and on light photographs. Neon `#e6ff3a` sits outside CMYK, so print uses a fluorescent yellow-green spot ink matched to a printed proof, never the CMYK conversion. White on the Plus-One's blue Tyvek band needs an opaque white ink, checked on a printed proof; on the fabric band the white is the bare fabric.
- **Clear space:** at least the stub's width on every side of the mark, and a quarter of the icon's height around the icon; on a printed wristband the band's own edges are the clear space above and below the mark, at least 3mm each on the 25.4mm Tyvek band and 1.4mm each on the 20mm fabric band, where the mark runs 17.2mm tall and about 40mm wide (the print minimum), with the stub's width clear at either end. Square icon files pad the icon by the same share of their side, except the tab icon, whose band fills the square's height and runs off its sides so the A holds at 16px.
- **Sticker and WhatsApp:** the round sticker (name above, date below, the mark in the middle, neon on ink) is for 70mm and larger; the WhatsApp picture is the icon on ink filling the circle, because arc lettering is unreadable at chat-list size.

**The One Ink Rule.** The logo is one shape in one colour; never outline it, extrude it, shadow it, split it across colours or fill its letters.

### Buttons
Blunt, heavy and square, like a ticket-booth sign.
- **Shape:** square (0px), 56px tall, 24px side padding; 48px tall with 12px corners inside floating bars.
- **Primary:** neon fill, ink label in Bricolage 800 17px. Used on ink ground and in floating bars.
- **Dark:** ink fill, neon label; used on neon and paper surfaces (the band's buy column, the offer, Stay).
- **Ghost:** transparent with a 1.5px inset ring in the current text colour; secondary actions beside a dark button.
- **Add to calendar:** a ghost button with a chevron that drops a white card of two links, Google Calendar and Apple Calendar or Outlook, with no JavaScript; it opens to the right, so it sits at the start of its row (Home and Stay beside the map button, the Ticket under the Ticket, `register/done` under the Tickets).
- **WhatsApp buttons:** ghost buttons that open the person's own WhatsApp with the message typed in. The Ticket and Sweat Pass page has "Save or send to WhatsApp" before Add to calendar, and WhatsApp asks whom to send to; on `register/done` each card has one beside "Open ticket" at that button's 48px: "Save to my WhatsApp" on the Guest's, "Send to Tunde's WhatsApp" (first name) on the Plus-One's.
- **Hover / Focus:** lifts 1px over 0.12s; focus shows a 3px outline offset 3px in `--focus-ring`: neon on ink and blue, ink on paper, white and neon, set by the surface the control sits on.
- **Label:** the primary action always reads "Sign up free" and opens the Free Workout Pass; the paid action reads "Get a ticket" and always comes second, as a link or a button after the free one; "band" belongs to the copy around it, never the button. Checkout reads "Pay ₦50,000".

### Inputs / Fields
- **Style:** white card fill, 1px `line-on-paper` stroke, 2px corners, 56px tall, 17px text, label above in `field-label`, hint below at 13px muted.
- **Hover:** stroke darkens to 40% ink.
- **Focus:** stroke turns ink and a 4px neon ring appears around the field.
- **Checkbox:** 22px square, 1.5px ink stroke, 2px corners; checked fills ink with a neon tick.
- **Switch:** 52 by 30px capsule, grey off, ink on with a neon knob that slides 22px.
- **Staff screens (on ink):** fields are ink with a 40% white stroke (`field-stroke-on-ink`, 3.4:1), 48px tall, brighter on hover, neon with a soft neon ring on focus; a select carries its own chevron 16px in from the edge; "(optional)" sits on the label's line and a hint or error sits 8px under its field; checkboxes and radios fill neon with an ink tick or dot when checked.

### Navigation
- **Nav pill (Home):** fixed liquid-glass bar with the logo lockup (icon and Anton wordmark) at left; on phone it spans the width 12px from the edges with a 44px menu button and a neon "Tickets" button at the right edge, so buying is one tap from every page; on desktop it centres as a pill with four Bricolage 600 15px links (underline on hover) and a neon "Get your ticket" button with 11px corners. The phone menu button has a 10px-cornered 14% white fill and two white bars sheared on the logo's lean, the lower one shorter so the pair never reads as an equals sign; open, the bars turn into a cross. The list it drops is solid ink, because a blur inside the blurred bar cannot reach the page. Below 340px the name and icon step down to 15px and 20px so the bar stays on one line.
- **Operate header (Register, Your Ticket):** solid ink bar 60px tall, the logo lockup, uppercase label meta with FAF-03 in neon; Register adds a 6px neon stripe beneath.
- **Phone action bar:** fixed liquid-glass bar (80% tint on Home and over Register's paper) 10px from the bottom and sides (respecting the safe area) with the Anton price and a neon button; on Home it slides in once the hero has left the screen and hides while the offer or final call is in view.
- **Footer:** the page's tail, opened by the Ticket perforation (2px dashed white at 35%): the logo lockup, the brand line and the FAF-03 date and venue meta at left; "Follow us" in Anton 30px, one line of what the accounts carry, and a neon wristband stub at right, one part per account (the platform's one-colour glyph, its name in `label`, the handle in Bricolage 800 20px with the @ at 400, an arrow), divided by the Ticket perforation with its notches cut from the ink page; then a hairline over the page links, the year, Terms and Privacy and the contact email. The two columns sit side by side from 1100px, where both handles fit on one line; below that the brand sits above the stub, whose parts stack on phones. On Home it sits a full section gap (128px) below the final call. No QR codes: a desktop visitor clicks, and the printed Wristbands already hand off to the phone.

### Cards / Containers
- **Offer columns:** no card; three columns divided by 1px 20% ink rules on the neon section, each with a wristband swatch legend (26 by 10px bar in the wristband's own colour; the neon swatch carries an ink outline so it shows on neon and paper), an Anton head and a short body.
- **Fact lists:** term in `label`, value in Bricolage 800 at 15px to 18px.
- **Price stamp (Home's after party):** the night's price on its photo, leaning -7 degrees on the hero diagonal: solid ink with a 5px neon double rule, "Admit two · FAF-03" in `label`, the price in Anton (52px phone, 72px desktop, where it hangs off the photo into the gap), and the neon and blue wristband swatches before "For you and a Plus-One". Flat like a Ticket: no shadow.

### The Band (signature)
The hero's full-width flat neon band, laid out like a Neo City obi: a stacked Anton wordmark ("Fit / Africa / Fest") with a small Bricolage strap line; vertical venue text read bottom to top; the FAF-03 catalogue mark set vertically beside boxed tags (year, city, date); four numbered inclusions with vertical labels; a large Anton countdown with "DAYS TO GO"; and a barcode graphic above "Free" in Anton, the dark "Sign up free" button and, under it, the after party's price as a link to the ticket. It is the one place every fact lives, so it is never split, never scrolled horizontally and never repeated as decoration.

### Ticket
A solid wristband-shaped card per person: neon with ink text for the Guest, electric blue with white text for the Plus-One. Anton kind ("Guest" or "Plus-One"), the person's name in Bricolage 800 24px, the wristband colour named beneath, a fact list, the perforation, and the QR on a white quiet zone with its short code in tabular `label`. Secondary text on a Ticket (fact terms, the wristband caption, the code, the sample marker) stays at 90% or more of the text colour so it holds AA on both neon and blue. On desktop it takes wristband proportions (body, 24px perforation, 300px code column); the vertical FAF-03 mark rides at the top. On Register a compact neon stub summarises the order beside the form; on phones, where the stub is hidden, the same rows sit flat on paper above Pay, and the Pay bar's caption carries the fee. The Ticket page heading is capped at 18ch so the QR and its code fit the first screen of a phone. The confirmation page's cards carry the same perforation, with a note about a card's action inside that card. Register's option cards end in one of three ways: the card's button (dark on the white card, neon on the ink card, 48px), a boxed "Chosen" tag for the way in already open below, or plain text when it is closed. Component values are recorded in `docs/design/ui-registry.md`.

### Wristbands
The printed wristbands are strips of Tickets, drawn in millimetres by `scripts/wristbands.mjs` into `brand/wristbands/` from the logo's own paths and Anton and Bricolage outlines, so no file depends on an installed font. Each Ticket of the strip runs the logo's mark at the band's height, the band's half of the brand line in Anton (11mm caps), a perforation of dashes leaning on the hero diagonal, and a two-line stub tag in Bricolage 800 (2.4mm caps, letter-spaced) naming the session, the band and its hours.
- **Three bands:** white with ink for the workout band at the Morning Workout ("WORKOUT BY DAY", "MORNING WORKOUT", 06:00 to 11:00; it read "SWEAT BY DAY" until 5 November 2026, before any band was printed); neon with ink for Guests and electric blue with white for Plus-Ones at the after party ("RAVE BY NIGHT", "AFTER PARTY · GUEST" or "AFTER PARTY · PLUS-ONE", "FROM 8PM"; the stubs read "THE RAVE" until 5 November 2026). A Ticket holder ends the day wearing two, and the stacked pair reads "Workout by day. Rave by night."
- **Fabric (first choice):** 20 by 350mm, dye-sublimated edge to edge with 2mm of bleed, closed with a locking slider that cannot reopen without cutting the band; the slider's 10mm is plain colour. One plate per ink, in black: the workout band prints ink; the Guest band prints the fluorescent ground and the ink lettering; the Plus-One band prints blue around the lettering, which stays the white fabric, so it needs no white ink.
- **Tyvek (fallback):** 25.4 by 254mm, one ink on stock already in the band's colour (opaque white on the blue), a single Ticket from 10mm in; the 40mm adhesive tab at the far end stays clear.
- **Engraving:** behind the print, like a printed ticket's security ground, two mirrored braids of fine waves cross into a lattice that a slow swell pinches into lenses along the band, in the print colour (0.12mm lines on fabric, 0.2mm on Tyvek, 10 and 8 lines to a braid), with a halo of bare band round every letter and the mark so no line touches them. It stays a tint: most of the band's colour shows, so the colour still reads at a glance.
- **Follow stub (fabric only):** after the first Ticket, where the tail leaves the slider and lies flat, two QR codes (Instagram, then TikTok) at the mark's 17.2mm, each beside a two-line tag like the band's stub naming the platform and the handle. They hold `fitafricafest.com/instagram` and `/tiktok`, which forward to the accounts set in Admin settings, so a renamed account needs no reprint. ECC M with a 2-module quiet zone gives 0.52mm modules; a code reads dark on light, so the neon and white bands print the modules and keep the quiet zone clear of the engraving, and the blue band prints a white square with the modules left blue. The Tyvek band has no room for them beside its one Ticket.
- **Inside print:** where both faces print, the inside carries the brand line, "Every gym and fitness crew, one floor.", with the edition, the session and Lagos, in Bricolage 800 at 2.2mm caps end to end.
- **Nothing personal:** no name, Ticket code or order detail is printed on a band; the band means its colour and session, and the Ticket carries the person.
- **Proofs:** the neon is a fluorescent ink or fluorescent-dyed fabric and the blue is matched to the token on a printed proof; the finest lines are the engraving's 0.12mm and the finest solid shapes the mark's 0.53mm dashes. `wristbands-print.pdf` is the one-page brief for the printer.

### Share posts
The wristband share posts (`the-stack.png` at 1080 by 1350, `the-pair.png` at 1080 by 1080) lay the bands flat on ink, rising on the hero lean so the mark's leaning letters stand upright, running off both edges with one full Ticket centred, and each band shifted a little along its length as two bands on a wrist never line up. Touching bands are drawn as one piece and rotated together, so no seam runs along the diagonal. A foot line in Bricolage 800 at 60px in paper sits bottom-left over the domain, date and city in Bricolage 600 26px neon. The Stack pairs the workout and Guest bands; the Pair sets the Guest and Plus-One bands two wrists apart. Photographs of printed proofs on a wrist replace them once they exist.

### Motion
- **Signature opening (Home, once on load):** the day and night panels slide in from opposite sides over 0.9s on `cubic-bezier(.16,1,.3,1)` (day from bright monochrome, night from dim and desaturated) and meet on the diagonal; the hero lines rise 24px; the band snaps shut left to right like a wristband (`scaleX` 0.02 to 1.012 to 1 over 0.55s on `cubic-bezier(.2,1.4,.4,1)`); the band's contents appear; the countdown digits flip in on the X axis.
- **Functional:** button lift (0.12s), partner tile lift (3px over 0.12s, under a pointer only), field stroke and ring (0.15s), switch slide (0.22s), FAQ plus-to-minus (0.2s), action bar slide-in (0.35s on `cubic-bezier(.2,.8,.2,1)`).
- **Planned moments:** the Ticket snaps on (same snap curve) when payment is confirmed; the countdown flips at midnight Lagos time; the Door app fills the screen with the band to hand over (white for the workout band, neon for a Guest and blue for a Plus-One at The Rave) and red for every refusal.
- **Reduced motion:** under `prefers-reduced-motion: reduce` every animation and transition is off and content appears in its final state.

## Do's and Don'ts

### Do:
- **Do** put every hard fact (date, venue, FAF-03, inclusions, countdown, price) on the neon band in its column order.
- **Do** set neon surfaces with ink text and blue surfaces with white text.
- **Do** keep the day photograph monochrome and the night photograph in full colour, meeting on one diagonal with no seam.
- **Do** use Anton only in uppercase for display lines, Ticket kinds, prices, the countdown and FAF-03; use Bricolage Grotesque for everything else.
- **Do** label the primary action "Sign up free" everywhere, with "Get a ticket" after it.
- **Do** give every liquid-glass control its solid fallback for unsupported blur and for `prefers-reduced-transparency`, and use the 80% tint when the control floats over paper.
- **Do** switch off every animation and transition under `prefers-reduced-motion`.
- **Do** change a wristband or its share posts in `scripts/wristbands.mjs` and run `npm run wristbands`; keep the slider's 10mm and the Tyvek tab's 40mm clear.
- **Do** replace placeholder stock photos with real edition night photos and the pre-launch workout shoot, and never present stock as past attendees.

### Don't:
- **Don't** use electric blue for anything except the Plus-One.
- **Don't** put liquid glass, blur, shadows or gradients on Tickets, the band or content sections.
- **Don't** draw a line, stroke or gap along the day and night diagonal.
- **Don't** use marquees or scroll-triggered fade-ins; the only entrance is the signature opening.
- **Don't** add decorative gradients, blobs, pill badges or emoji icons.
- **Don't** round content corners; radius above 2px belongs to floating controls and switches.
- **Don't** set sentences, form labels or buttons in Anton.
- **Don't** redraw, retype, outline or recolour the logo by hand; change `scripts/logo.mjs` and run `npm run logo`.
- **Don't** edit files in `brand/wristbands/` by hand or print anything personal on a wristband.
