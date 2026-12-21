// Draws the three Wristbands and writes their print files. Each band is a
// strip of Tickets: the logo's mark at the band's full height, the half of
// the brand line that band stands for, and a perforated stub naming the band. A Ticket holder ends the day with two bands on one wrist,
// and the pair reads "Workout by day. Rave by night."
// Everything is drawn in millimetres from the logo's own paths
// (src/assets/logo.json, made by `npm run logo`) and Anton and Bricolage
// outlines, so no file depends on an installed font.
// Run `npm run wristbands` after changing a band, then commit what it writes
// to brand/wristbands/.
import { chromium } from "@playwright/test";
import { create } from "fontkitten";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { encode } from "uqr";

const root = path.resolve(import.meta.dirname, "..");
const out = (...p) => path.join(root, ...p);
const logo = JSON.parse(await readFile(out("src/assets/logo.json"), "utf8"));

// From src/styles/tokens.css.
const ink = "#0b0c0e";
const neon = "#e6ff3a";
const paper = "#f3f3ef";
const blue = "#1f2cff";
const white = "#ffffff";

const n = (v) => +v.toFixed(3);
const LEAN = 204 / 512;
const MARK = { d: logo.mark.d, width: +logo.mark.viewBox.split(" ")[2], height: +logo.mark.viewBox.split(" ")[3] };

const anton = create(await readFile(out("node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2")));
// Bricolage's default instance is its heaviest (800), which holds at 2mm on fabric.
const bricolage = create(await readFile(out("node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-standard-normal.woff2")));

/** `text` as outlines, its cap height `cap` mm, from `x` on `baseline`, with `tracking` mm between letters. */
function text(font, value, { x = 0, baseline = 0, cap, tracking = 0 }) {
	const k = cap / font.capHeight;
	let d = "";
	let at = x;
	for (const ch of value) {
		const g = font.glyphForCodePoint(ch.codePointAt(0));
		const start = at;
		for (const { command, args } of g.path.commands) {
			const pts = [];
			for (let i = 0; i < args.length; i += 2) pts.push(`${n(start + args[i] * k)} ${n(baseline - args[i + 1] * k)}`);
			d += { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" }[command] + pts.join(" ");
		}
		at += g.advanceWidth * k + tracking;
	}
	return { d, width: at - tracking - x };
}


/** The mark at `h` mm tall with its top-left corner at (x, y): the band shape in the print colour, the letters showing the band through it. */
const mark = (x, y, h) => ({
	svg: `<path fill-rule="evenodd" d="${placePath(MARK.d, h / MARK.height, x, y)}"/>`,
	width: (MARK.width * h) / MARK.height,
});

/** Path data scaled by `k` and moved by (x, y), arcs included, so a stroke round it is in millimetres. */
function placePath(d, k, x, y) {
	return d.replace(/([MLQCZA])([^MLQCZA]*)/g, (_, cmd, rest) => {
		const v = rest.trim() ? rest.trim().split(/[ ,]+/).map(Number) : [];
		if (cmd === "Z") return "Z";
		if (cmd === "A") return `A${n(v[0] * k)} ${n(v[1] * k)} ${v[2]} ${v[3]} ${v[4]} ${n(x + v[5] * k)} ${n(y + v[6] * k)}`;
		const o = [];
		for (let i = 0; i < v.length; i += 2) o.push(`${n(x + v[i] * k)} ${n(y + v[i + 1] * k)}`);
		return cmd + o.join(" ");
	});
}

/**
 * The engraved ground, like a printed ticket's: two braids of fine waves
 * that cross along the band from `x0` to `x1`, kept `margin` from its edges,
 * `lines` to a braid.
 * Each line is drawn in the print colour, thin enough to read as a tint.
 */
function engraving(x0, x1, height, margin, lines = 10) {
	const mid = height / 2;
	const reach = mid - margin;
	// Two mirrored braids of the same wave make a regular lattice; a slow
	// swell pinches it into lenses along the band.
	const wave = 10;
	const swell = 44;
	let d = "";
	for (const dir of [1, -1]) {
		for (let k = 0; k < lines; k++) {
			const phase = (2 * Math.PI * k) / lines;
			const pts = [];
			for (let x = x0; x <= x1 + 0.001; x += 0.25) {
				const amp = reach * (0.7 + 0.3 * Math.cos((2 * Math.PI * x) / swell));
				pts.push(`${n(x)} ${n(mid + amp * Math.sin(dir * ((2 * Math.PI * x) / wave) + phase))}`);
			}
			d += `M${pts.join("L")}`;
		}
	}
	return d;
}

/**
 * A face's drawing in its inks: the ground, the engraving, a halo of ground
 * round the lettering so no line touches a letter, then the lettering. For a
 * plate, `ground` is null or black, and the halo is whatever the plate does
 * not print. `clearOnly` is ground kept clear of the engraving that prints
 * nothing itself: a code's quiet zone.
 */
function layers({ ground, ink, halo }, rect, body, engraved, clearOnly = "") {
	const lines = engraved ? `<path d="${engraved.d}" fill="none" stroke="${ink}" stroke-width="${engraved.weight}" stroke-linecap="round"/>` : "";
	const clear = engraved ? `<g fill="${halo}" stroke="${halo}" stroke-width="${engraved.halo}" stroke-linejoin="round">${body}${clearOnly}</g>` : "";
	return `${ground ? rect(ground) : ""}${lines}${clear}<g fill="${ink}">${body}</g>`;
}

/** A perforation across the band at `x`: dashes on the hero's lean, like the mark's. */
function perforation(x, top, bottom, dash, gap, weight) {
	let d = "";
	for (let y = top; y + dash <= bottom + 0.001; y += dash + gap) {
		const shift = (yy) => (bottom - yy) * LEAN;
		d += `M${n(x + shift(y))} ${n(y)}L${n(x + weight + shift(y))} ${n(y)}L${n(x + weight + shift(y + dash))} ${n(y + dash)}L${n(x + shift(y + dash))} ${n(y + dash)}Z`;
	}
	return d;
}

// The three bands: what they stand for and what they say.
const BANDS = {
	workout: { ground: white, print: ink, line: "WORKOUT BY DAY", tag: ["MORNING WORKOUT", "05.12.26 · 06:00–11:00"], inside: "MORNING WORKOUT" },
	guest: { ground: neon, print: ink, line: "RAVE BY NIGHT", tag: ["AFTER PARTY · GUEST", "05.12.26 · FROM 8PM"], inside: "AFTER PARTY" },
	"plus-one": { ground: blue, print: white, line: "RAVE BY NIGHT", tag: ["AFTER PARTY · PLUS-ONE", "05.12.26 · FROM 8PM"], inside: "AFTER PARTY" },
};

/**
 * One Ticket of the strip from `x`: the mark (whose own stub carries the
 * edition, 03), the line, the perforation and the band's stub. `h` is the
 * band's height and `markInset` the band kept clear above and below the
 * mark; returns the drawing and its length.
 */
function ticket(band, x, h, { markInset, lineCap, tagCap, gap }) {
	const mk = mark(x, markInset, h - 2 * markInset);
	let at = x + mk.width + gap;
	const line = text(anton, band.line, { x: at, baseline: (h + lineCap) / 2, cap: lineCap, tracking: lineCap * 0.03 });
	at += line.width + gap;
	const perf = perforation(at, h * 0.08, h * 0.92, h * 0.1, h * 0.06, Math.max(0.5, h * 0.035));
	at += h * 0.84 * LEAN + gap * 0.9;
	const lead = tagCap * 1.9;
	const top = h / 2 - lead / 2 + tagCap / 2;
	const tags = band.tag.map((t, i) => text(bricolage, t, { x: at, baseline: top + i * lead + tagCap / 2, cap: tagCap, tracking: tagCap * 0.12 }));
	at += Math.max(...tags.map((t) => t.width)) + gap * 1.6;
	return {
		svg: `${mk.svg}<path d="${line.d}${perf}${tags.map((t) => t.d).join("")}"/>`,
		length: at - x,
	};
}


/**
 * Fit Africa Fest's Instagram and TikTok, as the bands print them. The codes
 * hold the site's own addresses, which forward to the accounts set in Admin
 * settings (src/lib/socials.ts), so a renamed account needs no reprint.
 */
const SOCIALS = [
	{ name: "INSTAGRAM", handle: "@FITNESS_FESTF1", url: "https://fitafricafest.com/instagram" },
	{ name: "TIKTOK", handle: "@FITNESSFESTF1", url: "https://fitafricafest.com/tiktok" },
];

/** Modules of quiet zone round each code: half the standard four, which phone cameras read, so the modules can be larger. */
const QUIET = 2;

/**
 * A QR code `size` mm square, quiet zone included, with its top-left corner
 * at (x, y). A code reads dark on light, so on a light band the print is the
 * modules and the quiet zone is kept clear of the engraving; on the blue band,
 * whose print is white, the print is a white square with the modules left in
 * the band's blue.
 */
function code(band, url, x, y, size) {
	const { size: count, data } = encode(url, { ecc: "M", border: QUIET });
	const m = size / count;
	let modules = "";
	data.forEach((row, r) =>
		row.forEach((dark, c) => {
			if (dark) modules += `M${n(x + c * m)} ${n(y + r * m)}h${n(m)}v${n(m)}h${n(-m)}Z`;
		}),
	);
	const square = `M${n(x)} ${n(y)}h${n(size)}v${n(size)}h${n(-size)}Z`;
	const darkBand = band.print === white;
	return {
		svg: darkBand ? `<path fill-rule="evenodd" d="${square}${modules}"/>` : `<path d="${modules}"/>`,
		clear: darkBand ? "" : `<path d="${square}"/>`,
		module: m,
	};
}

/**
 * The follow stub from `x`: each account's code, its name and its handle,
 * set like the band's own stub. Returns the drawing, the ground it keeps
 * clear and its length.
 */
function follow(band, x, h, { markInset, tagCap, gap }) {
	const size = h - 2 * markInset;
	const lead = tagCap * 1.9;
	const top = h / 2 - lead / 2 + tagCap / 2;
	let at = x;
	let body = "";
	let clear = "";
	for (const account of SOCIALS) {
		const qr = code(band, account.url, at, markInset, size);
		body += qr.svg;
		clear += qr.clear;
		at += size + gap * 0.5;
		const lines = [account.name, account.handle].map((t, i) => text(bricolage, t, { x: at, baseline: top + i * lead + tagCap / 2, cap: tagCap, tracking: tagCap * 0.12 }));
		body += `<path d="${lines.map((l) => l.d).join("")}"/>`;
		at += Math.max(...lines.map((l) => l.width)) + gap * 1.6;
	}
	return { svg: body, clear, length: at - x };
}

/**
 * The fabric band: 20 by 350mm, dye-sublimated edge to edge, the clasp
 * crimped on the first 10mm. At 20mm the mark is 40mm wide, the Logo's print
 * minimum, with 1.4mm of band above and below it.
 */
const FABRIC = { length: 350, height: 20, clasp: 10, bleed: 2, type: { markInset: 1.4, lineCap: 11, tagCap: 2.4, gap: 6 } };

/**
 * How each fabric band separates, one plate per ink, each in black: `print`
 * is the lettering; `ground` the whole band, the lettering printed over it;
 * `knockout` the whole band less the lettering, which stays the white fabric.
 */
const FABRIC_PLATES = {
	workout: { black: "print" },
	guest: { "fluorescent-yellow": "ground", black: "print" },
	"plus-one": { blue: "knockout" },
};

/** The inks of a face: in its colours, or as one plate in black (where white is no ink). */
const inks = (band, plate) =>
	({
		undefined: { ground: band.ground, ink: band.print, halo: band.ground },
		print: { ground: null, ink: "#000000", halo: "#ffffff" },
		knockout: { ground: "#000000", ink: "#ffffff", halo: "#000000" },
	})[plate];

/** The fabric engraving: 0.12mm lines, which sublimation holds. */
const FABRIC_LINE = { weight: 0.12, halo: 0.9 };

/** A fabric face, its lettering `body` on the band: in its colours, or as one plate. */
function paint(band, body, { bleed = 0, plate, engraved, clear = "" } = {}) {
	const { length, height } = FABRIC;
	const rect = (fill) => `<rect x="${-bleed}" y="${-bleed}" width="${length + 2 * bleed}" height="${height + 2 * bleed}" fill="${fill}"/>`;
	// The fluorescent plate is the whole band; the black prints over it.
	const drawing = plate === "ground" ? rect("#000000") : layers(inks(band, plate), rect, body, engraved, clear);
	return svg(length, height, drawing, bleed);
}

/**
 * The outside of the fabric band, engraved from the clasp to the end: a
 * Ticket, the follow stub, then Tickets to the end. The Ticket is the first
 * 200mm, the part that goes round the wrist once the slider closes; the stub
 * starts the tail past the slider, which lies flat to scan.
 */
function fabric(band, options) {
	const { length, height, clasp, type } = FABRIC;
	const first = ticket(band, clasp + 2, height, type);
	const stub = follow(band, clasp + 2 + first.length, height, type);
	let body = first.svg + stub.svg;
	for (let x = clasp + 2 + first.length + stub.length; x < length; ) {
		const t = ticket(band, x, height, type);
		body += t.svg;
		x += t.length;
	}
	return paint(band, body, { ...options, clear: stub.clear, engraved: { d: engraving(clasp + 1, length, height, 1.2), ...FABRIC_LINE } });
}

/** The inside of the fabric band, for a printer that sublimates both faces: the brand line, quietly, end to end. */
function fabricInside(band, options) {
	const { length, height, clasp } = FABRIC;
	const cap = 2.2;
	const phrase = `EVERY GYM AND FITNESS CREW, ONE FLOOR.   FIT AFRICA FEST 03 · ${band.inside} · LAGOS   `;
	let d = "";
	for (let x = clasp + 2; x < length; ) {
		const t = text(bricolage, phrase, { x, baseline: (height + cap) / 2, cap, tracking: cap * 0.12 });
		d += t.d;
		x += t.width + cap;
	}
	return paint(band, `<path d="${d}"/>`, options);
}

/**
 * The Tyvek band: 25.4 by 254mm on a stock already in the band's colour, one
 * ink. The last 40mm is the adhesive tab, left clear; the mark keeps 3mm of
 * band above and below it (DESIGN.md, Logo).
 */
// The gap is 5mm, not the fabric's 6, so "WORKOUT BY DAY" (two letters longer than the old "SWEAT BY DAY") stays clear of the tab at the same letter size.
const TYVEK = { length: 254, height: 25.4, tab: 40, type: { markInset: 3, lineCap: 11, tagCap: 2.4, gap: 5 } };

/** The Tyvek engraving: 0.2mm lines, about the finest a one-ink Tyvek press holds. */
const TYVEK_LINE = { weight: 0.2, halo: 1.1 };

function tyvek(band, { withStock }) {
	const { length, height, tab, type } = TYVEK;
	const t = ticket(band, 10, height, type);
	if (10 + t.length > length - tab) throw new Error(`the Tyvek ${band.line} band runs into its tab`);
	const rect = (fill) => `<rect width="${length}" height="${height}" fill="${fill}"/>`;
	// Without the stock, the plate: what the one ink prints, in black.
	const engraved = { d: engraving(4, length - tab - 2, height, 2.4, 8), ...TYVEK_LINE };
	return svg(length, height, layers(inks(band, withStock ? undefined : "print"), rect, t.svg, engraved));
}

/** An SVG `w` by `h` mm, grown by `bleed` mm on every side past the trim. */
const svg = (w, h, body, bleed = 0) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${w + 2 * bleed}mm" height="${h + 2 * bleed}mm" viewBox="${-bleed} ${-bleed} ${w + 2 * bleed} ${h + 2 * bleed}">${body}</svg>\n`;

// The finest line: the mark's perforation dashes, 12 units of its 392.
const FINEST = ((12 * (FABRIC.height - 2 * FABRIC.type.markInset)) / MARK.height).toFixed(2);

await mkdir(out("brand/wristbands"), { recursive: true });
const files = {};
for (const [name, band] of Object.entries(BANDS)) {
	files[`fabric-${name}.svg`] = fabric(band, { bleed: FABRIC.bleed });
	for (const [ink, plate] of Object.entries(FABRIC_PLATES[name])) files[`fabric-${name}-plate-${ink}.svg`] = fabric(band, { bleed: FABRIC.bleed, plate });
	files[`fabric-${name}-inside.svg`] = fabricInside(band, { bleed: FABRIC.bleed });
	for (const [ink, plate] of Object.entries(FABRIC_PLATES[name])) files[`fabric-${name}-inside-plate-${ink}.svg`] = fabricInside(band, { bleed: FABRIC.bleed, plate });
	files[`tyvek-${name}.svg`] = tyvek(band, { withStock: true });
	files[`tyvek-${name}-plate.svg`] = tyvek(band, { withStock: false });
}
for (const [name, body] of Object.entries(files)) await writeFile(out("brand/wristbands", name), body);

const browser = await chromium.launch();

// Print masters: one PDF per file at its size with bleed, vector throughout.
const pdfPage = await browser.newPage();
for (const [name, body] of Object.entries(files)) {
	const [, w, h] = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(body);
	await pdfPage.setContent(`<!doctype html><style>@page{size:${w}mm ${h}mm;margin:0}*{margin:0}svg{display:block;width:${w}mm;height:${h}mm}</style>${body}`);
	await pdfPage.pdf({ path: out("brand/wristbands", name.replace(".svg", ".pdf")), width: `${w}mm`, height: `${h}mm`, printBackground: true, pageRanges: "1" });
}

const dataUrl = (body) => `data:image/svg+xml;base64,${Buffer.from(body).toString("base64")}`;

const fonts = `@font-face{font-family:Anton;src:url(data:font/woff2;base64,${(await readFile(out("node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2"))).toString("base64")}) format("woff2")}
@font-face{font-family:Bricolage;src:url(data:font/woff2;base64,${(await readFile(out("node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-opsz-normal.woff2"))).toString("base64")}) format("woff2");font-weight:200 800}`;

const shot = await browser.newPage({ deviceScaleFactor: 2 });
/** Renders `html` at `w` by `h` px; with `h` of "fit", as tall as its content. Returns the height. */
async function render(file, w, h, html, css = "") {
	await shot.setViewportSize({ width: w, height: h === "fit" ? 800 : h });
	const height = h === "fit" ? "auto" : `${h}px`;
	await shot.setContent(`<!doctype html><style>${fonts}*{margin:0;box-sizing:border-box}body{width:${w}px;height:${height};overflow:hidden}${css}</style>${html}`);
	await shot.evaluate(() => document.fonts.ready);
	const fitted = h === "fit" ? await shot.evaluate(() => Math.ceil(document.body.scrollHeight)) : h;
	await shot.setViewportSize({ width: w, height: fitted });
	await shot.screenshot({ path: out("brand/wristbands", file) });
	return fitted;
}

// The hero's diagonal leans 204 across for 512 down; the posts lay the bands
// up on it, so the mark's leaning letters stand upright.
const LEAN_DEG = (Math.atan(LEAN) * 180) / Math.PI;

/**
 * Bands laid flat across a post, rising on the lean and running off both
 * edges, with the middle of one Ticket (mark, line and stub) at the centre.
 * `rows` are the bands from the top, each with a gap in mm before it and a
 * shift in mm along the band, as two bands on a wrist never line up.
 */
function laid(rows, { scale, top }) {
	const { height, type } = FABRIC;
	const unit = ticket(BANDS.workout, 0, height, type).length;
	// The middle of a band, three Tickets long, with its middle Ticket centred.
	const length = 3 * unit;
	const centre = 1.5 * unit;
	const strip = (band) => {
		let body = "";
		for (let x = 0; x < length; x += unit) body += ticket(band, x, height, type).svg;
		const rect = (fill) => `<rect width="${length}" height="${height}" fill="${fill}"/>`;
		return svg(length, height, layers(inks(band), rect, body, { d: engraving(0, length, height, 1.2), ...FABRIC_LINE }));
	};
	const total = rows.reduce((sum, r) => sum + (r.gap ?? 0) + height, 0);
	// All rows in one drawing, so touching bands rotate as one piece with no seam.
	let y = 0;
	let body = "";
	for (const { band, gap = 0, shift = 0 } of rows) {
		y += gap;
		body += `<g transform="translate(${n(-shift)} ${n(y)})">${strip(band).replace(/^<svg[^>]*>|<\/svg>\n$/g, "")}</g>`;
		y += height;
	}
	const drawing = svg(length, total, body);
	return `<div style="position:absolute;left:50%;top:${top}px;transform:rotate(${n(-LEAN_DEG)}deg)"><img src="${dataUrl(drawing)}" style="position:absolute;left:${n(-centre * scale)}px;top:${n((-total / 2) * scale)}px;width:${n(length * scale)}px;height:${n(total * scale)}px"></div>`;
}

const postCss = `main{position:relative;height:100%;background:${ink};color:${paper};font-family:Bricolage;overflow:hidden}
	.foot{position:absolute;left:72px;right:72px;bottom:80px;display:grid;gap:18px}
	.foot strong{font-weight:800;font-size:60px;line-height:1.02;letter-spacing:-.01em;max-width:20ch}
	.foot span{font-weight:600;font-size:26px;color:${neon}}`;
const where = "fitafricafest.com · Saturday 5 December · Lagos";

// The Stack: the morning's band and the night's on one wrist, for the share post.
await render(
	"the-stack.png",
	1080,
	1350,
	`<main>${laid([{ band: BANDS.workout }, { band: BANDS.guest, shift: 9 }], { scale: 5.6, top: 650 })}<p class="foot"><strong>A ticket gets you both.</strong><span>${where}</span></p></main>`,
	postCss,
);

// The pair: a Guest's band and their Plus-One's, two wrists apart.
await render(
	"the-pair.png",
	1080,
	1080,
	`<main>${laid([{ band: BANDS.guest }, { band: BANDS["plus-one"], gap: 9, shift: -14 }], { scale: 5.4, top: 420 })}<p class="foot"><strong>Your ticket includes a named Plus-One.</strong><span>${where}</span></p></main>`,
	postCss,
);

// One page for the printer: the files, the sizes, the inks and the proof checks.
{
	const flat = (body, len, ht, scale) => `<img src="${dataUrl(body)}" style="display:block;width:${n(len * scale)}px;height:${n(ht * scale)}px">`;
	const row = (title, note, body, len, ht, scale) => `<figure><figcaption><b>${title}</b>${note}</figcaption>${flat(body, len, ht, scale)}</figure>`;
	const fs = 3.6;
	const ts = 4.6;
	const sheetHeight = await render(
		"wristbands-print.png",
		1400,
		"fit",
		`<main>
		<h1>Fit Africa Fest wristbands</h1>
		<p class="lede">Three bands. Everyone at the Morning Workout gets the white one. At the after party, Guests get neon and Plus-Ones get blue. A Ticket holder wears two by the end of the day, and together they read <b>Workout by day. Rave by night.</b></p>
		<h2>Fabric</h2><p class="spec">First choice: 20 × 350mm, dye-sublimated, with a locking slider.</p>
		${row("Workout", "white fabric, black print · fabric-workout.pdf · plate: fabric-workout-plate-black.pdf", fabric(BANDS.workout), 350, 20, fs)}
		${row("Guest", "fluorescent yellow-green, black print · fabric-guest.pdf · plates: fabric-guest-plate-fluorescent-yellow.pdf, fabric-guest-plate-black.pdf", fabric(BANDS.guest), 350, 20, fs)}
		${row("Plus-One", "electric blue, white print · fabric-plus-one.pdf · plate: fabric-plus-one-plate-blue.pdf", fabric(BANDS["plus-one"]), 350, 20, fs)}
		${row("Inside, if both faces print", "fabric-*-inside.pdf · plates: fabric-*-inside-plate-*.pdf, the same inks as the outside", fabricInside(BANDS.guest), 350, 20, fs)}
		<ul>
		<li>Each file has 2mm of bleed on every side. The band itself is 20 × 350mm.</li>
		<li>The first 10mm on the left is where the slider is crimped on: plain colour, nothing printed.</li>
		<li>fabric-*.pdf shows each band in its colours. The plate files carry one ink each, in black: print from those.</li>
		<li>The neon is a fluorescent ink, or the fabric dyed fluorescent yellow-green, matched to a printed proof. Its plain CMYK version prints a dull lime, so never use it.</li>
		<li>Match the blue to #1F2CFF on a printed proof. The white letters on it are the fabric showing through, so no white ink is needed.</li>
		<li>The fine wave pattern behind the print is part of the design, printed in the same ink: ${FABRIC_LINE.weight}mm lines. Check on the proof that it holds and does not fill in.</li>
		<li>The finest solid shapes are the dashes in the logo, ${FINEST}mm wide. Check they hold too.</li>
		<li>Once closed, the slider must not open again without cutting the band.</li>
		<li>Each band carries two QR codes, Instagram and TikTok, on the tail past the slider. They are ${n(FABRIC.height - 2 * FABRIC.type.markInset)}mm square with a quiet zone of ${QUIET} modules, each module ${n(code(BANDS.workout, SOCIALS[0].url, 0, 0, FABRIC.height - 2 * FABRIC.type.markInset).module)}mm. Scan both on the printed proof, band flat and band on a wrist, with an iPhone and an Android phone; each opens the Fit Africa Fest account it names.</li>
		<li>Hand the bands out with the tail uncut: cutting it removes the codes.</li>
		</ul>
		<h2>Tyvek</h2><p class="spec">If fabric can't be made in time: 25.4 × 254mm, with an adhesive tab.</p>
		${row("Workout", "tyvek-workout-plate.pdf · white stock, black ink", files["tyvek-workout.svg"], 254, 25.4, ts)}
		${row("Guest", "tyvek-guest-plate.pdf · fluorescent yellow stock, black ink", files["tyvek-guest.svg"], 254, 25.4, ts)}
		${row("Plus-One", "tyvek-plus-one-plate.pdf · blue stock, opaque white ink", files["tyvek-plus-one.svg"], 254, 25.4, ts)}
		<ul>
		<li>One ink on coloured stock. The plate files carry the print in black, whatever ink it prints in.</li>
		<li>The right 40mm is the adhesive tab and its security cuts: nothing is printed there.</li>
		<li>The wave pattern behind the print is ${TYVEK_LINE.weight}mm lines in the same ink. Check on the proof that it holds.</li>
		<li>White on the blue band needs an opaque white ink. Check it on a printed proof.</li>
		<li>The Tyvek band has no room for the Instagram and TikTok codes, so only the fabric band carries them.</li>
		</ul>
		<h2>Before the full run</h2>
		<ul>
		<li>One printed proof of each band, on the real material, checked in daylight and under the party's lights.</li>
		<li>Order 10% more of each band than the number of people expected.</li>
		</ul>
		</main>`,
		`main{background:${paper};color:${ink};padding:64px;font:20px/1.45 Bricolage;display:grid;gap:18px;align-content:start}
		h1{font:400 76px/.92 Anton;text-transform:uppercase}h2{font:400 32px/1 Anton;text-transform:uppercase;margin-top:28px}
		.lede{font-size:24px;max-width:58ch}.spec{font-weight:600;margin-top:-10px}figure{display:grid;gap:8px}figcaption b{font-weight:800;margin-right:12px}
		figure img{outline:1px solid rgba(11,12,14,.2)}ul{padding-left:24px;display:grid;gap:6px;max-width:70ch}`,
	);
	// The same page as a PDF, to send with the files.
	await shot.pdf({ path: out("brand/wristbands", "wristbands-print.pdf"), width: "1400px", height: `${sheetHeight}px`, printBackground: true, pageRanges: "1" });
}

// 300dpi images of each band in its colours, bleed included, for a printer
// who works from images rather than PDFs.
{
	const k = 300 / 25.4;
	const image = await browser.newPage({ deviceScaleFactor: 1 });
	for (const name of Object.keys(files).filter((f) => /^(fabric|tyvek)-[a-z-]+\.svg$/.test(f) && !f.includes("plate") && !f.includes("inside"))) {
		const body = files[name];
		const [, w, h] = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(body);
		const pw = Math.round(w * k);
		const ph = Math.round(h * k);
		await image.setViewportSize({ width: pw, height: ph });
		await image.setContent(`<style>*{margin:0}</style><img src="${dataUrl(body)}" style="display:block;width:${pw}px;height:${ph}px">`);
		await image.screenshot({ path: out("brand/wristbands", name.replace(".svg", "-300dpi.png")) });
	}
}

await browser.close();
console.log("wristband files written");
