// Renders the WhatsApp / Open Graph share cards (1200 by 630 PNG) into
// public/og/ from the design tokens and the self-hosted fonts. No photograph
// and no third-party asset: type and flat colour only, so the cards carry
// nothing that needs clearing. Run `npm run og-images` after changing a card,
// then commit the PNGs.
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const font = async (file) => (await readFile(path.join(root, "node_modules", file))).toString("base64");
const anton = await font("@fontsource/anton/files/anton-latin-400-normal.woff2");
const antonExt = await font("@fontsource/anton/files/anton-latin-ext-400-normal.woff2");
const bricolage = await font("@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-opsz-normal.woff2");
// The logo, drawn by scripts/logo.mjs.
const { mark } = JSON.parse(await readFile(path.join(root, "src", "assets", "logo.json"), "utf8"));

// From src/styles/tokens.css.
const ink = "#0b0c0e";
const neon = "#e6ff3a";
const day = "#64666c";
const night = "#1b1c20";

const CARDS = {
	home: { lines: ["Workout by day.", "Rave by night."], strap: "A fitness festival for Lagos" },
	programme: { lines: ["Programme"], strap: "Workouts by day, the rave by night" },
	faq: { lines: ["Questions"], strap: "Tickets, Plus-Ones and rooms, answered" },
	stay: { lines: ["Accommodation"], strap: "Book a room at the venue" },
	partners: { lines: ["Partners"], strap: "Sponsors and vendors welcome" },
	terms: { lines: ["Terms and", "Privacy"], strap: "Your ticket, your data, the Mailing List" },
};

const html = ({ lines, strap }) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Anton;src:url(data:font/woff2;base64,${anton}) format("woff2");unicode-range:U+0000-00FF}
@font-face{font-family:Anton;src:url(data:font/woff2;base64,${antonExt}) format("woff2");unicode-range:U+0100-02FF,U+20A0-20C0}
@font-face{font-family:Bricolage;src:url(data:font/woff2;base64,${bricolage}) format("woff2");font-weight:200 800}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:${ink};color:#fff;font-family:Bricolage;overflow:hidden;position:relative}
.p{position:absolute;top:0;height:410px;width:62%}
.d{left:0;background:${day};clip-path:polygon(0 0,95% 0,66% 100%,0 100%)}
.n{right:0;background:${night};clip-path:polygon(33% 0,100% 0,100% 100%,4% 100%)}
h1{position:absolute;left:56px;bottom:244px;font:400 ${lines.length > 1 ? 104 : 136}px/0.9 Anton;text-transform:uppercase;letter-spacing:-.005em}
h1 span{display:block}
.band{position:absolute;left:0;right:0;bottom:0;height:220px;background:${neon};color:${ink};display:flex;align-items:stretch;justify-content:space-between;padding:28px 56px}
.wm{font:400 52px/.86 Anton;text-transform:uppercase}
.wm small{display:block;font:800 18px/1.3 Bricolage;letter-spacing:.06em;margin-top:10px}
.facts{display:flex;flex-direction:column;justify-content:space-between;align-items:flex-end;text-align:right}
.date{font:400 76px/1 Anton}
.venue{font:800 20px/1.35 Bricolage;letter-spacing:.06em;text-transform:uppercase}
.logo{position:absolute;top:40px;right:48px;height:132px;width:auto}
</style></head><body>
<div class="p d"></div><div class="p n"></div>
<svg class="logo" viewBox="${mark.viewBox}"><path d="${mark.d}" fill="${neon}" fill-rule="evenodd"/></svg>
<h1>${lines.map((l) => `<span>${l}</span>`).join("")}</h1>
<div class="band"><p class="wm">Fit<br>Africa<br>Fest<small>${strap}</small></p>
<div class="facts"><p class="date">SAT 05.12.26</p><p class="venue">Welcome Centre Hotels<br>Ikeja, Lagos</p></div></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
for (const [name, card] of Object.entries(CARDS)) {
	await page.setContent(html(card), { waitUntil: "load" });
	await page.evaluate(() => document.fonts.ready);
	await page.screenshot({ path: path.join(root, "public", "og", `${name}.png`), type: "png" });
	console.log(`public/og/${name}.png`);
}
await browser.close();
