// The photographs on Home, in one list. The images under `public/images/`
// are made from this list by `npm run photos` (scripts/photos.mjs), which
// crops, sizes and treats each one and writes AVIF and WebP; Home reads the
// same list to write its <picture> markup, preloads and credits. Nothing is
// fetched from a photo library at runtime.
//
// The current set is free Unsplash stock (Unsplash License, never Unsplash+),
// chosen in the design round as stand-ins until the committee supplies the
// edition night photos and the pre-launch workout shoot. Stock must never be
// presented as past attendees, so the alt text says "stock photo". The
// Unsplash License needs no credit on the page; the photographers are kept below. Swapping in the committee's photos is in
// docs/deploy.md > Photos.
//
// Credits (Unsplash License, https://unsplash.com/license):
// - Day hero: Ben Iwara (@1hundredimages), https://unsplash.com/photos/emMMuApQyrs
// - Night hero and By night: Chidera Faustina Okeke (@thefourthwxll), https://unsplash.com/photos/MwNl75L1f4g
// - Film poster: Random Institute (@randominstitute), https://unsplash.com/photos/6d3-Ugc55Eo
// Each page said "Free to use under the Unsplash License" when checked on 19 October 2026.
//
// Plain data only (no enums, no runtime imports) so Node can load this file
// directly from scripts/photos.mjs.

/** Where the generated files live, under `public/` and on the site. */
export const PHOTO_DIR = "/images/stand-in";

/** The image formats written for every size, best first. */
export const PHOTO_FORMATS = ["avif", "webp"] as const;

/**
 * Baked into the files rather than applied with a CSS filter, so the browser
 * does no work: `mono` is black and white (the day photo, DESIGN.md),
 * `colour` is untouched (the night).
 */
export type Treatment = "mono" | "colour";

/** One crop of a photo, served at several widths. */
export interface PhotoCrop {
	/** Media query this crop is for; the last crop in a list has none and is the fallback. */
	media?: string;
	/** Crop shape, width by height. */
	aspect: readonly [number, number];
	/** Point to keep in frame, as fractions of the original's width and height (CSS object-position). */
	focus: readonly [number, number];
	/** Pixel widths written for this crop. */
	widths: readonly number[];
	/** The `sizes` attribute: how wide the image shows at each viewport. */
	sizes: string;
}

export interface Photo {
	/** File name stem: files are `<name>-<crop index>-<width>.<format>`. */
	name: string;
	/** Original to crop from: an https URL, or a path relative to the repo root. */
	source: string;
	treatment: Treatment;
	/** Describes the scene; stock says so, and never implies Fit Africa Fest attendees. */
	alt: string;
	/** The photographer, kept for the record; null for the committee's own photos. */
	credit: { name: string; url: string } | null;
	crops: readonly PhotoCrop[];
}

const PHONE = "(max-width: 899px)";
const DESKTOP = "(min-width: 900px)";

/**
 * Most a width in a crop's `widths` may grow on the one before it. Browsers
 * take the narrowest file at least as wide as `sizes` times the pixel ratio,
 * so this bounds how much wider than the screen needs a fetched file can be
 * (21%); `scripts/photos.mjs` refuses a list with a wider step.
 */
export const SRCSET_STEP = 1.21;

/**
 * The hero panels as the hero CSS in src/pages/index.astro sizes them (keep
 * the two in step): 62vw by 480px on a phone, 60vw by the viewport less 290px
 * (never under 520px) on a desktop.
 */
const HERO_PHONE = { width: "62vw", height: "480px" } as const;
const HERO_DESKTOP = { width: "60vw", height: "max(520px, 100vh - 290px)" } as const;

/**
 * `sizes` for a crop shown with `object-fit: cover` in a hero panel. Cover
 * scales the image until it fills both sides, so in a panel taller than the
 * crop it is drawn wider than the panel: the panel's height times the crop's
 * aspect. A browser without max() in `sizes` skips the first entry and takes
 * the panel's width.
 */
function heroSizes(panel: { width: string; height: string }, aspect: readonly [number, number]): string {
	const ratio = Math.ceil((aspect[0] / aspect[1]) * 1e4) / 1e4;
	return `max(${panel.width}, ${panel.height} * ${ratio}), ${panel.width}`;
}

// The phone crops (1:2) match the phone panel, so they are drawn at about the
// panel's width (240px when a phone under 387px makes the panel taller than
// 1:2): 800px at 3x on a 430px phone. The desktop panel runs from about 2.2:1
// (1920 by 720) to 0.7:1 (1280 by 1400), and cover draws the landscape crops
// up to 1480px (day, 4:3) and 1665px (night, 3:2) wide on a 1400px tall
// window: 2960px and 3330px at 2x, hence desktop widths up to 3000 and 3400.
const PHONE_WIDTHS = [510, 615, 740, 890, 1070, 1290] as const;

export const DAY: Photo = {
	name: "day",
	source: "https://images.unsplash.com/photo-1771402900065-695cc47bb432",
	treatment: "mono",
	alt: "Stock photo in black and white: two runners wearing race numbers smile and pose at a city race.",
	credit: { name: "Ben Iwara", url: "https://unsplash.com/photos/emMMuApQyrs" },
	crops: [
		{ media: PHONE, aspect: [1, 2], focus: [0.3, 0.22], widths: PHONE_WIDTHS, sizes: heroSizes(HERO_PHONE, [1, 2]) },
		{
			media: DESKTOP,
			aspect: [4, 3],
			focus: [0.5, 0.22],
			widths: [830, 1000, 1200, 1440, 1730, 2080, 2500, 3000],
			sizes: heroSizes(HERO_DESKTOP, [4, 3]),
		},
	],
};

export const NIGHT: Photo = {
	name: "night",
	source: "https://images.unsplash.com/photo-1790843970635-bdb1418bf2f7",
	treatment: "colour",
	alt: "Stock photo: three people dancing by a pool at night.",
	credit: { name: "Chidera Faustina Okeke", url: "https://unsplash.com/photos/MwNl75L1f4g" },
	crops: [
		{ media: PHONE, aspect: [1, 2], focus: [0.55, 0.08], widths: PHONE_WIDTHS, sizes: heroSizes(HERO_PHONE, [1, 2]) },
		{
			media: DESKTOP,
			aspect: [3, 2],
			focus: [0.6, 0],
			widths: [830, 1000, 1200, 1440, 1730, 2080, 2500, 3000, 3400],
			sizes: heroSizes(HERO_DESKTOP, [3, 2]),
		},
	],
};

/**
 * The By night image beside its copy: the night photo again, at 4:5, in a box
 * of the same shape (no cover scaling). It is 550px wide from 1240px up, the
 * grid's 1.1fr column from 900px, and the page less its 20px gutters on a
 * phone: 1170px at 3x on a 430px phone.
 */
export const BY_NIGHT: Photo = {
	...NIGHT,
	name: "by-night",
	crops: [
		{
			aspect: [4, 5],
			focus: [0.55, 0.08],
			widths: [400, 480, 580, 700, 840, 1010, 1210, 1450],
			sizes: "(min-width: 1240px) 550px, (min-width: 900px) calc((100vw - 192px) * 0.524), calc(100vw - 40px)",
		},
	],
};

export const PHOTOS: readonly Photo[] = [DAY, NIGHT, BY_NIGHT];

/** A crop's pixel height at a given width. */
export function cropHeight(crop: PhotoCrop, width: number): number {
	return Math.round((width * crop.aspect[1]) / crop.aspect[0]);
}

/** A generated file's path on the site. */
export function photoFile(photo: Photo, crop: number, width: number, format: string): string {
	return `${PHOTO_DIR}/${photo.name}-${crop}-${width}.${format}`;
}

/** The `srcset` for one crop in one format. */
export function photoSrcset(photo: Photo, crop: number, format: string): string {
	return photo.crops[crop].widths.map((w) => `${photoFile(photo, crop, w, format)} ${w}w`).join(", ");
}

/**
 * `<link rel="preload" as="image">` attributes for the LCP photo, one per
 * crop, so the browser fetches the hero before it has parsed the page. AVIF
 * only: a browser that cannot read AVIF skips the preload by its `type`.
 */
export function photoPreloads(photo: Photo): { media?: string; imagesrcset: string; imagesizes: string; type: string }[] {
	return photo.crops.map((crop, i) => ({
		media: crop.media,
		imagesrcset: photoSrcset(photo, i, "avif"),
		imagesizes: crop.sizes,
		type: "image/avif",
	}));
}

