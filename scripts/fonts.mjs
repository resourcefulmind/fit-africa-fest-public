// Builds the Latin + Naira font files the site self-hosts (src/lib/fonts.ts).
// Fontsource only ships ₦ in its Latin Extended slice, so a page with a price
// used to download a second 31 KB file per family. This cuts one file per
// family from the full Google Fonts source, with the same Latin characters as
// Fontsource's slice plus U+20A6. Run `npm run fonts` after changing the
// ranges, then commit the files. The sources are fetched once, at a pinned
// google/fonts commit and checked against their SHA-256, into
// node_modules/.cache/fonts; the site itself never asks a font host for anything.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import subsetFont from "subset-font";
import { ANTON_FILE, BRICOLAGE_FILE, FONT_DIR, LATIN, NAIRA } from "../src/lib/fonts.ts";

const root = path.resolve(import.meta.dirname, "..");
const cacheDir = path.join(root, "node_modules", ".cache", "fonts");

// The google/fonts commit carrying Anton 2.116 and Bricolage Grotesque 1.001,
// the versions in @fontsource/anton and @fontsource-variable/bricolage-grotesque 5.3.0.
const COMMIT = "cee74d7ca45d66d5c1878c828645c862f2788d2d";

// `features` are the OpenType features Fontsource's Latin slice of each font keeps:
// the rest (small caps, alternates, superiors) add glyphs the site never sets.
const FONTS = [
	{
		out: ANTON_FILE,
		source: "ofl/anton/Anton-Regular.ttf",
		sha256: "a4ba3a92350ebb031da0cb47630ac49eb265082ca1bc0450442f4a83ab947cab",
		features: ["ccmp", "dnom", "frac", "liga", "locl", "numr", "kern", "mark", "mkmk"],
	},
	{
		out: BRICOLAGE_FILE,
		source: "ofl/bricolagegrotesque/BricolageGrotesque[opsz,wdth,wght].ttf",
		sha256: "413e7357809ddd12fd80a96a8a396de0e401638d4acd3cb3e37532f0472ac682",
		features: ["ccmp", "dnom", "frac", "locl", "numr", "pnum", "tnum", "kern", "mark", "mkmk"],
		// Fontsource's opsz file keeps the optical size and weight axes and fixes the width at its default.
		variationAxes: { wdth: 100 },
	},
];

/** Every code point in a CSS unicode-range list such as "U+0000-00FF,U+0131". */
function codePoints(ranges) {
	const points = [];
	for (const part of ranges.split(",")) {
		const [from, to = from] = part.trim().replace(/^U\+/i, "").split("-");
		for (let cp = parseInt(from, 16); cp <= parseInt(to, 16); cp++) points.push(cp);
	}
	return points;
}

/** The source font's bytes: fetched once, cached, and refused if they are not the pinned file. */
async function source({ source: file, sha256 }) {
	const cached = path.join(cacheDir, `${COMMIT.slice(0, 12)}-${path.basename(file)}`);
	let bytes;
	try {
		bytes = await readFile(cached);
	} catch {
		const url = `https://raw.githubusercontent.com/google/fonts/${COMMIT}/${file.split("/").map(encodeURIComponent).join("/")}`;
		const response = await fetch(url);
		if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
		bytes = Buffer.from(await response.arrayBuffer());
		await mkdir(cacheDir, { recursive: true });
		await writeFile(cached, bytes);
	}
	const actual = createHash("sha256").update(bytes).digest("hex");
	if (actual !== sha256) throw new Error(`${file}: SHA-256 ${actual}, expected ${sha256}`);
	return bytes;
}

const text = String.fromCodePoint(...codePoints(`${LATIN},${NAIRA}`));
await mkdir(path.join(root, FONT_DIR), { recursive: true });
for (const font of FONTS) {
	const woff2 = await subsetFont(await source(font), text, {
		targetFormat: "woff2",
		keepFeatures: font.features,
		...(font.variationAxes ? { variationAxes: font.variationAxes } : {}),
	});
	const out = path.join(root, FONT_DIR, font.out);
	await writeFile(out, woff2);
	console.log(`${path.relative(root, out)}: ${(woff2.length / 1024).toFixed(1)} KB`);
}
