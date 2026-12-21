// Character ranges for the self-hosted fonts, shared by astro.config.mjs (the
// @font-face unicode-range) and scripts/fonts.mjs (which builds the files).

/** Fontsource's Latin slice: what every page's copy is written in. */
export const LATIN =
	"U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

/** The Naira sign. Fontsource files it under Latin Extended; ours sits in the Latin file, so a price costs no second download. */
export const NAIRA = "U+20A6";

/**
 * Fontsource's Latin Extended slice, less the Naira sign: names and content
 * with letters such as ṣ or ğ still render in the brand fonts, from a file
 * only those pages download.
 */
export const LATIN_EXT =
	"U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20A5,U+20A7-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

/** Where scripts/fonts.mjs writes the Latin and Naira files, relative to the repo root. */
export const FONT_DIR = "src/assets/fonts";

export const ANTON_FILE = "anton-latin-naira-400-normal.woff2";
export const BRICOLAGE_FILE = "bricolage-grotesque-latin-naira-opsz-normal.woff2";
