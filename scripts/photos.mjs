// Makes Home's photographs from the list in src/lib/photos.ts: crops each
// original to every shape it shows in, bakes in its treatment (black and white
// for the day, colour for the night), and writes AVIF and WebP at each
// width into public/<PHOTO_DIR>. Run `npm run photos` after changing the list,
// then commit the files. Originals are fetched once into
// node_modules/.cache/photos (or read from the repo when `source` is a path);
// the site itself never asks a photo library for anything.
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { PHOTOS, PHOTO_DIR, PHOTO_FORMATS, SRCSET_STEP, cropHeight } from "../src/lib/photos.ts";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "public", PHOTO_DIR);
const cacheDir = path.join(root, "node_modules", ".cache", "photos");

// Chosen by eye on 3x phone and 2x desktop crops: AVIF 50 and WebP 72 smeared
// skin, hair and fabric; AVIF 62 keeps them and holds the phone hero near
// 60 KB. 4:2:0 chroma halves the colour detail no one sees at 2x and 3x and
// saves about 6% on the colour photos (the black and white ones carry none).
const ENCODE = {
	avif: (img) => img.avif({ quality: 62, effort: 6, chromaSubsampling: "4:2:0" }),
	webp: (img) => img.webp({ quality: 80, effort: 6, smartSubsample: true }),
};

// Unsplash's CDN serves the camera file at up to this width (never larger):
// enough for the widest crop (the 3400px night hero).
const UNSPLASH_WIDTH = 6000;

/** The original's bytes: a repo path as is, a URL fetched once and cached. */
async function original(source) {
	if (!source.startsWith("https://")) return readFile(path.resolve(root, source));
	const url = new URL(source);
	const cached = path.join(cacheDir, `${path.basename(url.pathname)}-${UNSPLASH_WIDTH}.jpg`);
	try {
		return await readFile(cached);
	} catch {
		// Not cached yet.
	}
	if (url.hostname === "images.unsplash.com") {
		url.search = "";
		url.searchParams.set("fm", "jpg");
		url.searchParams.set("q", "95");
		url.searchParams.set("fit", "max");
		url.searchParams.set("w", String(UNSPLASH_WIDTH));
	}
	const response = await fetch(url);
	if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	await mkdir(cacheDir, { recursive: true });
	await writeFile(cached, bytes);
	return bytes;
}

/** The largest box of the crop's shape inside the original, placed by its focus point. */
function cropBox(width, height, crop) {
	const ratio = crop.aspect[0] / crop.aspect[1];
	const w = Math.min(width, Math.round(height * ratio));
	const h = Math.min(height, Math.round(w / ratio));
	return {
		left: Math.round((width - w) * crop.focus[0]),
		top: Math.round((height - h) * crop.focus[1]),
		width: w,
		height: h,
	};
}

function treat(img, treatment) {
	if (treatment === "mono") return img.grayscale();
	return img;
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

for (const photo of PHOTOS) {
	const source = sharp(await original(photo.source)).rotate();
	const { width, height } = await source.metadata();
	for (const [index, crop] of photo.crops.entries()) {
		const box = cropBox(width, height, crop);
		for (const [i, w] of crop.widths.entries()) {
			if (i > 0 && w / crop.widths[i - 1] > SRCSET_STEP) {
				throw new Error(`${photo.name} crop ${index}: ${crop.widths[i - 1]}px to ${w}px is a wider step than ${SRCSET_STEP} (src/lib/photos.ts)`);
			}
			if (w > box.width) throw new Error(`${photo.name} crop ${index}: ${w}px is wider than the ${box.width}px original crop`);
			for (const format of PHOTO_FORMATS) {
				const img = treat(source.clone().extract(box).resize(w, cropHeight(crop, w)), photo.treatment);
				await ENCODE[format](img).toFile(path.join(outDir, `${photo.name}-${index}-${w}.${format}`));
			}
		}
	}
}

let total = 0;
for (const file of (await readdir(outDir)).sort()) {
	const { size } = await stat(path.join(outDir, file));
	total += size;
	console.log(`${String(size).padStart(8)}  ${PHOTO_DIR}/${file}`);
}
console.log(`${String(total).padStart(8)}  total`);
