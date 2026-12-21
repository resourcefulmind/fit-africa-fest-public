/** Fixed facts and links the public pages share. Anything an Admin edits lives in D1 instead. */

export const SITE_ORIGIN = "https://fitafricafest.com";

/** The short brand line (footer, the Home band): people from every fitness group, under no gym's name. */
export const BRAND_LINE = "Every gym and fitness crew, one floor.";

/** The longer brand line, where a full sentence fits. */
export const BRAND_LINE_LONG = "Gyms, run clubs and crews from across Lagos, together for one day.";

/** The Register page: it opens on the Free Workout Pass, the main way in. */
export const REGISTER_PATH = "/register";

/** Every "Sign up free" goes here: Register, opened on the Free Workout Pass (docs/specs/sweat-pass.md). */
export const SWEAT_PASS_PATH = "/register?for=sweat#sweat";

/** Every "Get a ticket" goes here: Register, opened on the paid ticket for the whole day. */
export const TICKET_PATH = "/register?for=rave#rave";
/** Five friends registered and paid for together (docs/specs/squads.md). */
export const SQUAD_PATH = "/squad";

export const VENUE = {
	name: "Welcome Centre Hotels",
	shortName: "Welcome Centre",
	street: "70 Airport Road, Orile Oshodi",
	area: "Ikeja, Lagos",
	town: "Ikeja",
	mapsUrl: "https://www.google.com/maps/search/?api=1&query=Welcome%20Centre%20Hotels%2C%2070%20Airport%20Road%2C%20Orile%20Oshodi%2C%20Ikeja%2C%20Lagos",
} as const;

export const PAGES = [
	{ name: "Programme", href: "/programme" },
	{ name: "Accommodation", href: "/stay" },
	{ name: "Partners", href: "/partners" },
	{ name: "FAQ", href: "/faq" },
] as const;

export const TERMS_PATH = "/terms";

/** Questions and data requests (Terms and Privacy). An Email Routing rule sends it to a person (docs/deploy.md). */
export const CONTACT_EMAIL = "hello@fitafricafest.com";

/** Share cards: one image per page, 1200 by 630, in public/og (made by scripts/og-images.mjs). */
export type ShareImage = "home" | "programme" | "faq" | "stay" | "partners" | "terms";

