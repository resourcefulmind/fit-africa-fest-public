// Draws the Fit Africa Fest logo and writes every file made from it. F A F
// is cut out of a wristband: a band whose ends lean on the Home
// photos' diagonal (204 across for 512 down), with a perforated stub carrying
// the edition number. Each drawing is one path filled in one colour, so it
// prints in a single ink and the letters show whatever sits behind it.
// Run `npm run logo` after changing the drawing, then commit what it writes:
//   src/assets/logo.json          path data for the Logo component
//   public/favicon.svg            browser tab icon
//   public/apple-touch-icon.png   iPhone home screen icon
//   public/icon-*.png, public/site.webmanifest   Android home screen icons
//   public/brand/email-logo.png   header image for the Guest emails
//   brand/                        print, sticker and WhatsApp files
import { chromium } from "@playwright/test";
import { create } from "fontkitten";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const out = (...p) => path.join(root, ...p);

// From src/styles/tokens.css.
const ink = "#0b0c0e";
const neon = "#e6ff3a";
const paper = "#f3f3ef";
const blue = "#1f2cff";

// Letters are drawn upright on a 300-unit grid, then sheared on the lean.
const H = 300;
const LEAN = 204 / 512;
const shear = ([x, y]) => [x + (H - y) * LEAN, y];
const n = (v) => +v.toFixed(2);
const poly = (pts) => "M" + pts.map(shear).map(([x, y]) => `${n(x)} ${n(y)}`).join("L") + "Z";

function letterF(x) {
	const s = 74, w = 156, t = 62, mw = 128, my = 124;
	return [[x, 0], [x + w, 0], [x + w, t], [x + s, t], [x + s, my], [x + mw, my], [x + mw, my + t - 4], [x + s, my + t - 4], [x + s, H], [x, H]];
}

// The sport A: an upright right leg, the left leg on the diagonal, a flat
// top, and no crossbar: its counter shows the band.
function letterA(x, { w = 240, s = 76, leg = 84 } = {}) {
	const rx = x + w - s;
	const apexY = H - ((rx - x - leg) * H) / (rx - x);
	return [[rx, 0], [x + w, 0], [x + w, H], [rx, H], [rx, apexY], [x + leg, H], [x, H]];
}

// The band's outline, with ticket notches (half circles) cut into its top and
// bottom edges at the perforation. Edges are horizontal after the shear, so
// the notches stay round.
function bandOutline(x0, x1, y0, y1, notchX, r) {
	const [tlx] = shear([x0, y0]);
	const [trx] = shear([x1, y0]);
	const [brx] = shear([x1, y1]);
	const [blx] = shear([x0, y1]);
	let d = `M${n(tlx)} ${y0}`;
	if (notchX !== undefined) {
		const [tx] = shear([notchX, y0]);
		const [bx] = shear([notchX, y1]);
		d += `L${n(tx - r)} ${y0}A${r} ${r} 0 0 0 ${n(tx + r)} ${y0}`;
		d += `L${n(trx)} ${y0}L${n(brx)} ${y1}`;
		d += `L${n(bx + r)} ${y1}A${r} ${r} 0 0 0 ${n(bx - r)} ${y1}`;
	} else {
		d += `L${n(trx)} ${y0}L${n(brx)} ${y1}`;
	}
	return d + `L${n(blx)} ${y1}Z`;
}

// Anton outlines, so no lettering depends on an installed font.
const anton = create(await readFile(out("node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2")));
const glyphs = (text) => [...text].map((ch) => anton.glyphForCodePoint(ch.codePointAt(0)));

// A glyph path through any point transform, as SVG path data.
function glyphPath(g, map) {
	let d = "";
	for (const { command, args } of g.path.commands) {
		const pts = [];
		for (let i = 0; i < args.length; i += 2) pts.push(map(args[i], args[i + 1]));
		const p = pts.map(([x, y]) => `${n(x)} ${n(y)}`).join(" ");
		d += { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" }[command] + p;
	}
	return d;
}

// "03" set up the stub, reading bottom to top, sheared with the letters.
function stubNumber(cx, cy, size) {
	const k = size / anton.unitsPerEm;
	const gs = glyphs("03");
	const total = gs.reduce((a, g) => a + g.advanceWidth * k, 0);
	const cap = anton.capHeight * k;
	let along = 0;
	let d = "";
	for (const g of gs) {
		const start = along;
		d += glyphPath(g, (gx, gy) => shear([cx + cap / 2 - gy * k, cy + total / 2 - (start + gx * k)]));
		along += g.advanceWidth * k;
	}
	return d;
}

// Shift only coordinates, leaving arc radii and flags alone.
function shiftPath(d, dx, dy) {
	return d.replace(/([MLQCZA])([^MLQCZA]*)/g, (_, cmd, rest) => {
		const v = rest.trim() ? rest.trim().split(/[ ,]+/).map(Number) : [];
		if (cmd === "Z") return "Z";
		if (cmd === "A") return `A${v[0]} ${v[1]} ${v[2]} ${v[3]} ${v[4]} ${n(v[5] + dx)} ${n(v[6] + dy)}`;
		const o = [];
		for (let i = 0; i < v.length; i += 2) o.push(`${n(v[i] + dx)} ${n(v[i + 1] + dy)}`);
		return cmd + o.join(" ");
	});
}

function build(parts, x0, x1, y0, y1) {
	const minX = shear([x0, y1])[0];
	const maxX = shear([x1, y0])[0];
	const d = shiftPath(parts.join(""), -minX, -y0);
	return { viewBox: `0 0 ${n(maxX - minX)} ${n(y1 - y0)}`, width: maxX - minX, height: y1 - y0, d };
}

// The mark: F A F, the perforated stub and "03".
function mark() {
	// The A tucks under the first F's arms so both gaps read alike.
	const fx2 = 392;
	const letters = [letterF(0), letterA(112), letterF(fx2)].map(poly);
	// Stub details are sized to survive a 40mm print: 12-unit dashes, 26-unit notches.
	const x0 = -50, x1 = 712, y0 = -46, y1 = 346, perf = 596;
	const dashes = [];
	for (let y = -8; y + 22 <= 312; y += 34) dashes.push(poly([[perf - 6, y], [perf + 6, y], [perf + 6, y + 22], [perf - 6, y + 22]]));
	return build([bandOutline(x0, x1, y0, y1, perf, 26), ...letters, ...dashes, stubNumber((perf + x1) / 2 + 4, 150, 96)], x0, x1, y0, y1);
}

// The icon: the A alone in a short band with its stub notches, for the tab,
// the home screen, WhatsApp and the menu bar. Its A is a little heavier than
// the mark's so it holds at 16px.
function icon() {
	const x0 = -50, x1 = 392, y0 = -50, y1 = 350;
	return build([bandOutline(x0, x1, y0, y1, 322, 26), poly(letterA(0, { w: 250, s: 90, leg: 96 }))], x0, x1, y0, y1);
}

const MARK = mark();
const ICON = icon();

const place = (m, w, h, pad) => {
	const sc = Math.min((w - 2 * pad) / m.width, (h - 2 * pad) / m.height);
	return `translate(${n((w - m.width * sc) / 2)} ${n((h - m.height * sc) / 2)}) scale(${+sc.toFixed(5)})`;
};
const fill = (m, colour) => `<path fill-rule="evenodd" fill="${colour}" d="${m.d}"/>`;
const svg = (viewBox, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>\n`;
const alone = (m, colour) => svg(m.viewBox, fill(m, colour));
const square = (m, bg, colour, pad, radius = 0) =>
	svg("0 0 512 512", `<rect width="512" height="512"${radius ? ` rx="${radius}"` : ""} fill="${bg}"/><g transform="${place(m, 512, 512, pad)}">${fill(m, colour)}</g>`);

// Arc lettering for the round sticker.
function arcText(text, { size, tracking, radius, top }) {
	const k = size / anton.unitsPerEm;
	const gs = glyphs(text);
	const adv = gs.map((g) => g.advanceWidth * k + tracking);
	const total = adv.reduce((a, b) => a + b, 0) - tracking;
	let s = -total / 2;
	let d = "";
	gs.forEach((g, i) => {
		const mid = s + (g.advanceWidth * k) / 2;
		s += adv[i];
		if (!g.path.commands.length) return;
		// Top text runs clockwise with its tops outward; bottom text runs
		// anticlockwise with its tops toward the centre; both read left to right.
		const t = top ? (3 * Math.PI) / 2 + mid / radius : Math.PI / 2 - mid / radius;
		const ox = 256 + radius * Math.cos(t), oy = 256 + radius * Math.sin(t);
		const rot = top ? t + Math.PI / 2 : t - Math.PI / 2;
		const c = Math.cos(rot), sn = Math.sin(rot);
		const lift = top ? 0 : anton.capHeight * k;
		d += glyphPath(g, (gx, gy) => {
			const lx = gx * k - (g.advanceWidth * k) / 2, ly = -gy * k + lift;
			return [ox + lx * c - ly * sn, oy + lx * sn + ly * c];
		});
	});
	return d;
}

// The round sticker, two inks (neon on ink), 70mm and larger: the name
// arched above, the mark, and the date set straight beneath it.
function sticker() {
	const t = nameText("LAGOS · 05.12.26", 0, 0, 34, 7);
	const date = nameText("LAGOS · 05.12.26", 256 - t.width / 2, 392, 34, 7);
	return svg(
		"0 0 512 512",
		`<circle cx="256" cy="256" r="256" fill="${ink}"/>` +
			`<path fill="${neon}" d="${arcText("FIT AFRICA FEST", { size: 46, tracking: 5, radius: 176, top: true })}"/>` +
			`<g transform="${place(MARK, 512, 512, 72)}">${fill(MARK, neon)}</g>` +
			`<path fill="${neon}" d="${date.d}"/>`,
	);
}

// Every square export pads the icon by the same share of its side.
const PAD = 72;
// WhatsApp crops to a circle, so the band grows until its corners near the rim.
const avatar = svg("0 0 512 512", `<rect width="512" height="512" fill="${ink}"/><g transform="${place(ICON, 512, 512, 50)}">${fill(ICON, neon)}</g>`);

// The name in Anton outlines, laid on a baseline from x, as SVG path data.
function nameText(text, x, baseline, size, tracking) {
	const k = size / anton.unitsPerEm;
	let d = "";
	let at = x;
	for (const g of glyphs(text)) {
		const start = at;
		d += glyphPath(g, (gx, gy) => [start + gx * k, baseline - gy * k]);
		at += g.advanceWidth * k + tracking;
	}
	return { d, width: at - tracking - x, cap: anton.capHeight * k };
}

// Lockups for sponsors and print, clear space built into the box. The
// horizontal one matches the site: icon beside the name, 22 to 17.
function lockups(iconColour, nameColour) {
	const ih = ICON.height, size = (ih * 17) / 22, gap = (ih * 6) / 22, m = ih / 4;
	const cap = (anton.capHeight * size) / anton.unitsPerEm;
	const t = nameText("FIT AFRICA FEST", m + ICON.width + gap, m + ih / 2 + cap / 2, size, size * 0.03);
	const w = m + ICON.width + gap + t.width + m, h = ih + 2 * m;
	const horizontal = svg(`0 0 ${n(w)} ${n(h)}`, `<path fill-rule="evenodd" fill="${iconColour}" transform="translate(${n(m)} ${n(m)})" d="${ICON.d}"/><path fill="${nameColour}" d="${t.d}"/>`);
	// Stacked: the mark over the name, the name as wide as the mark.
	const sm = MARK.width / 8;
	const probe = nameText("FIT AFRICA FEST", 0, 0, 100, 3);
	// The name spans the band's bottom edge, which starts at the box's left.
	const bandBottom = MARK.width - MARK.height * LEAN;
	const ssize = (100 * bandBottom) / probe.width;
	const scap = (anton.capHeight * ssize) / anton.unitsPerEm;
	const sgap = MARK.height * 0.14;
	const st = nameText("FIT AFRICA FEST", sm, sm + MARK.height + sgap + scap, ssize, ssize * 0.03);
	const sw = MARK.width + 2 * sm, sh = sm + MARK.height + sgap + scap + sm;
	const stacked = svg(`0 0 ${n(sw)} ${n(sh)}`, `<path fill-rule="evenodd" fill="${iconColour}" transform="translate(${n(sm)} ${n(sm)})" d="${MARK.d}"/><path fill="${nameColour}" d="${st.d}"/>`);
	return { horizontal, stacked, hw: w, hh: h, sw, sh };
}

await mkdir(out("src/assets"), { recursive: true });
await mkdir(out("public/brand"), { recursive: true });
await mkdir(out("brand"), { recursive: true });

await writeFile(
	out("src/assets/logo.json"),
	JSON.stringify({ mark: { viewBox: MARK.viewBox, d: MARK.d }, icon: { viewBox: ICON.viewBox, d: ICON.d } }, null, "\t") + "\n",
);
// The tab icon sizes the band to the square's height and lets it run off the
// sides, so the A is as big as it can be at 16px.
{
	const sc = 420 / ICON.height;
	// Shifted left so the top notch clears the rounded corner.
	const tx = (512 - ICON.width * sc) / 2 - 20 * sc, ty = (512 - ICON.height * sc) / 2;
	await writeFile(
		out("public/favicon.svg"),
		svg(
			"0 0 512 512",
			`<clipPath id="t"><rect width="512" height="512" rx="96"/></clipPath><g clip-path="url(#t)"><rect width="512" height="512" fill="${ink}"/><g transform="translate(${n(tx)} ${n(ty)}) scale(${+sc.toFixed(5)})">${fill(ICON, neon)}</g></g>`,
		),
	);
}

// Print files: one ink each. Pick by what the logo is printed on.
const files = {
	"mark-neon.svg": alone(MARK, neon), // on ink, black or a dark photo
	"mark-ink.svg": alone(MARK, ink), // on paper, white or the Guest neon wristband
	"mark-white.svg": alone(MARK, "#ffffff"), // on the Plus-One blue wristband or a light photo
	"icon-neon.svg": alone(ICON, neon),
	"icon-ink.svg": alone(ICON, ink),
	"icon-white.svg": alone(ICON, "#ffffff"),
	"sticker.svg": sticker(),
	"whatsapp-picture.svg": avatar,
};
const LOCKUPS = {
	"on-ink": lockups(neon, paper), // as on the site: neon icon, paper name
	neon: lockups(neon, neon),
	ink: lockups(ink, ink),
	white: lockups("#ffffff", "#ffffff"),
};
for (const [colour, l] of Object.entries(LOCKUPS)) {
	files[`lockup-horizontal-${colour}.svg`] = l.horizontal;
	files[`lockup-stacked-${colour}.svg`] = l.stacked;
}
for (const [name, body] of Object.entries(files)) await writeFile(out("brand", name), body);

// PNGs, rendered from the same SVG.
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function png(body, w, h, file, transparent = false) {
	await page.setViewportSize({ width: w, height: h });
	await page.setContent(`<!doctype html><style>*{margin:0}html,body{background:transparent}svg{display:block;width:${w}px;height:${h}px}</style>${body}`);
	await page.screenshot({ path: file, omitBackground: transparent });
}
const tall = (w) => Math.round((w * MARK.height) / MARK.width);
await png(square(ICON, ink, neon, PAD), 180, 180, out("public/apple-touch-icon.png"));
await png(avatar, 1080, 1080, out("brand/whatsapp-picture.png"));
await png(sticker(), 1080, 1080, out("brand/sticker.png"), true);
await png(alone(MARK, neon), 2400, tall(2400), out("brand/mark-neon.png"), true);
await png(alone(MARK, ink), 2400, tall(2400), out("brand/mark-ink.png"), true);
await png(alone(MARK, "#ffffff"), 2400, tall(2400), out("brand/mark-white.png"), true);
await png(square(ICON, ink, neon, PAD), 1024, 1024, out("brand/icon-1024.png"));
for (const [colour, l] of Object.entries(LOCKUPS)) {
	await png(l.horizontal, 2400, Math.round((2400 * l.hh) / l.hw), out("brand", `lockup-horizontal-${colour}.png`), true);
	await png(l.stacked, 1600, Math.round((1600 * l.sh) / l.sw), out("brand", `lockup-stacked-${colour}.png`), true);
}

// Tiles for slides and decks: the lockups on an ink ground, so they never
// land neon on white.
const tile = (body) => body.replace(/(<svg[^>]*>)/, `$1<rect width="100%" height="100%" fill="${ink}"/>`);
const onInk = LOCKUPS["on-ink"];
await png(tile(onInk.horizontal), 2400, Math.round((2400 * onInk.hh) / onInk.hw), out("brand/lockup-horizontal-tile.png"));
await png(tile(onInk.stacked), 1600, Math.round((1600 * onInk.sh) / onInk.sw), out("brand/lockup-stacked-tile.png"));

// One page for sponsors and printers: which file on which ground, sizes, and what never to do.
const bricolage = (await readFile(out("node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-opsz-normal.woff2"))).toString("base64");
const antonB64 = (await readFile(out("node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2"))).toString("base64");
const swatch = (bg, colour, file, label, extra = "") =>
	`<figure><div class="sw" style="background:${bg}">${svg(MARK.viewBox, `<path fill-rule="evenodd" fill="${colour}" ${extra} d="${MARK.d}"/>`)}</div><figcaption><b>${label}</b>${file}</figcaption></figure>`;
const usePage = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
await usePage.setContent(`<!doctype html><style>
@font-face{font-family:Anton;src:url(data:font/woff2;base64,${antonB64}) format("woff2")}
@font-face{font-family:Bricolage;src:url(data:font/woff2;base64,${bricolage}) format("woff2");font-weight:200 800}
*{margin:0;box-sizing:border-box}body{width:1400px;padding:56px;background:${paper};color:${ink};font:17px/1.45 Bricolage}
h1{font:400 64px/.95 Anton;text-transform:uppercase;margin-bottom:8px}h2{font:400 28px/1 Anton;text-transform:uppercase;margin:40px 0 16px}
.row{display:grid;grid-template-columns:repeat(4,1fr);gap:24px}figure{display:grid;gap:10px}figcaption b{display:block;font-weight:800}
.sw{height:150px;display:grid;place-items:center;padding:24px;border:1px solid rgba(11,12,14,.15)}.sw svg{width:100%;max-height:100%}
ul{padding-left:20px;display:grid;gap:6px}.no{position:relative}.no .sw{position:relative;overflow:hidden}.no .sw::after{content:"";position:absolute;left:-10%;right:-10%;top:calc(50% - 3px);height:6px;background:#d0021b;transform:rotate(-14deg)}
</style>
<h1>Fit Africa Fest logo</h1><p>Every file is in the brand folder. Use the file named for the background it sits on.</p>
<h2>Pick the file by the background</h2><div class="row">
${swatch(ink, neon, "mark-neon, lockup-horizontal-on-ink", "Dark backgrounds and dark photos")}
${swatch("#ffffff", ink, "mark-ink, lockup-horizontal-ink", "White and light backgrounds")}
${swatch(neon, ink, "mark-ink", "The Guest's neon wristband")}
${swatch(blue, "#ffffff", "mark-white", "The Plus-One's blue wristband")}
</div>
<h2>Slides and decks</h2><p>Use <b>lockup-horizontal-tile.png</b> or <b>lockup-stacked-tile.png</b>: they carry their own black background, so they work on any slide.</p>
<h2>Size and space</h2><ul>
<li>The full logo is never narrower than 120px on screen or 40mm in print. Smaller than that, use the icon, at least 16px.</li>
<li>Leave the width of the stub (the part with 03) clear on every side. On a 25mm wristband the band's own edges are the space above and below, at least 3mm each.</li>
<li>The round sticker is for 70mm and larger.</li></ul>
<h2>Printing</h2><ul>
<li>The neon prints as a fluorescent yellow-green spot ink, matched to a printed proof. Its CMYK conversion prints a dull lime, so never use it.</li>
<li>White on the blue wristband needs an opaque white ink. Check a printed proof before ordering.</li></ul>
<h2>Never</h2><div class="row">
<figure class="no">${`<div class="sw" style="background:#ffffff">${svg(MARK.viewBox, `<path fill-rule="evenodd" fill="${neon}" d="${MARK.d}"/>`)}</div>`}<figcaption><b>Neon on white</b>It disappears.</figcaption></figure>
<figure class="no">${`<div class="sw" style="background:#ffffff">${svg(MARK.viewBox, `<path fill-rule="evenodd" fill="none" stroke="${ink}" stroke-width="6" d="${MARK.d}"/>`)}</div>`}<figcaption><b>Outlined</b>The logo is always solid.</figcaption></figure>
<figure class="no">${`<div class="sw" style="background:#ffffff">${svg(MARK.viewBox, `<path fill-rule="evenodd" fill="${ink}" transform="scale(1 .6) translate(0 ${n(MARK.height * 0.33)})" d="${MARK.d}"/>`)}</div>`}<figcaption><b>Stretched or squashed</b>Keep its shape.</figcaption></figure>
<figure class="no">${`<div class="sw" style="background:#ffffff">${svg(MARK.viewBox, `<path fill-rule="evenodd" fill="${blue}" d="${MARK.d}"/>`)}</div>`}<figcaption><b>Other colours</b>Neon, black or white only.</figcaption></figure>
</div>
<h2>Questions</h2><p>Email hello@fitafricafest.com for any other file.</p>`);
await usePage.evaluate(() => document.fonts.ready);
await usePage.screenshot({ path: out("brand/logo-use.png"), fullPage: true });

// Android home-screen icons. The maskable one keeps the whole band inside
// the central circle Android may crop to.
await png(square(ICON, ink, neon, PAD), 192, 192, out("public/icon-192.png"));
await png(square(ICON, ink, neon, PAD), 512, 512, out("public/icon-512.png"));
{
	const sc = 400 / Math.hypot(ICON.width, ICON.height);
	const tx = (512 - ICON.width * sc) / 2, ty = (512 - ICON.height * sc) / 2;
	await png(
		svg("0 0 512 512", `<rect width="512" height="512" fill="${ink}"/><g transform="translate(${n(tx)} ${n(ty)}) scale(${+sc.toFixed(5)})">${fill(ICON, neon)}</g>`),
		512,
		512,
		out("public/icon-maskable-512.png"),
	);
}
await writeFile(
	out("public/site.webmanifest"),
	JSON.stringify(
		{
			name: "Fit Africa Fest",
			short_name: "Fit Africa Fest",
			start_url: "/",
			display: "browser",
			background_color: ink,
			theme_color: ink,
			icons: [
				{ src: "/icon-192.png", sizes: "192x192", type: "image/png" },
				{ src: "/icon-512.png", sizes: "512x512", type: "image/png" },
				{ src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
			],
		},
		null,
		"\t",
	) + "\n",
);

// Email header: the icon and the name on ink, 480 wide, drawn at twice that.
const fontB64 = (await readFile(out("node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2"))).toString("base64");
const header = await browser.newPage({ viewport: { width: 480, height: 64 }, deviceScaleFactor: 2 });
await header.setContent(`<!doctype html><style>@font-face{font-family:Anton;src:url(data:font/woff2;base64,${fontB64}) format("woff2")}
*{margin:0}body{width:480px;height:64px;background:${ink};display:flex;align-items:center;gap:6px;padding:0 20px;box-sizing:border-box}
svg{height:26px;width:auto;display:block}span{font:400 20px/1 Anton;color:${paper};text-transform:uppercase;letter-spacing:.02em}</style>
${alone(ICON, neon)}<span>Fit Africa Fest</span>`);
await header.evaluate(() => document.fonts.ready);
await header.screenshot({ path: out("public/brand/email-logo.png") });
await browser.close();
console.log("logo files written");
