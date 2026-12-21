// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { defineConfig, envField, fontProviders } from "astro/config";
import { ANTON_FILE, BRICOLAGE_FILE, FONT_DIR, LATIN, LATIN_EXT, NAIRA } from "./src/lib/fonts.ts";

const bricolage = "./node_modules/@fontsource-variable/bricolage-grotesque/files";
const anton = "./node_modules/@fontsource/anton/files";

// First the Latin file with ₦ (scripts/fonts.mjs), which every page uses; then
// Fontsource's Latin Extended file, which only downloads where a page has
// such a letter. Base.astro preloads the first Anton file only.
const LATIN_NAIRA = `${LATIN},${NAIRA}`;

// https://astro.build/config
export default defineConfig({
	site: "https://fitafricafest.com",
	// Pages prerender to static assets by default; a route that needs the
	// server opts out with `export const prerender = false`.
	output: "static",
	adapter: cloudflare({
		// Optimise images at build time; no Cloudflare Images binding at runtime.
		imageService: "compile",
	}),
	// Staff sessions live in D1 (spec: `sessions`), so Astro's KV session store
	// stays off and no SESSION namespace is provisioned on deploy.
	session: false,
	// Every page's CSS goes in its HTML: no stylesheet request between the
	// HTML and the first paint, for a few KB more per page.
	build: { inlineStylesheets: "always" },
	env: {
		schema: {
			// Cloudflare Web Analytics site token. Public by design: it ships in the
			// page. Set it as a build variable; with no token, no beacon renders.
			PUBLIC_CF_BEACON_TOKEN: envField.string({
				context: "client",
				access: "public",
				optional: true,
			}),
		},
	},
	// Self-hosted from the Fontsource packages so the first paint never waits
	// on a third-party font host.
	fonts: [
		{
			provider: fontProviders.local(),
			name: "Anton",
			cssVariable: "--font-anton",
			fallbacks: ["Impact", "sans-serif"],
			options: {
				variants: [
					{
						src: [`./${FONT_DIR}/${ANTON_FILE}`],
						weight: "400",
						style: "normal",
						unicodeRange: [LATIN_NAIRA],
					},
					{
						src: [`${anton}/anton-latin-ext-400-normal.woff2`],
						weight: "400",
						style: "normal",
						unicodeRange: [LATIN_EXT],
					},
				],
			},
		},
		{
			provider: fontProviders.local(),
			name: "Bricolage Grotesque",
			cssVariable: "--font-bricolage",
			fallbacks: ["sans-serif"],
			options: {
				variants: [
					{
						src: [`./${FONT_DIR}/${BRICOLAGE_FILE}`],
						weight: "200 800",
						style: "normal",
						unicodeRange: [LATIN_NAIRA],
					},
					{
						src: [`${bricolage}/bricolage-grotesque-latin-ext-opsz-normal.woff2`],
						weight: "200 800",
						style: "normal",
						unicodeRange: [LATIN_EXT],
					},
				],
			},
		},
	],
});
