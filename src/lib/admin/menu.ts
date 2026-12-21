import { REFUNDS_TO_DO_SQL } from "../online/refunds";
import { NOT_HANDLED_SQL } from "../partners/enquiries";

/**
 * The Admin menu, shared by every Admin page through the Staff layout: the
 * side menu on desktop and the More sheet on a phone list all of it; the
 * phone's bottom bar holds the pages opened most (`SHORTCUTS`).
 */
export interface MenuItem {
	label: string;
	href: string;
	/** A file to save rather than a page. */
	download?: boolean;
	/** Which count, if any, shows beside it. */
	count?: keyof MenuCounts;
}

export const MENU: { group: string | null; items: MenuItem[] }[] = [
	{ group: null, items: [{ label: "Home", href: "/admin" }] },
	{
		group: "Selling",
		items: [
			{ label: "People", href: "/admin/people" },
			{ label: "Squads", href: "/admin/squads" },
			{ label: "Committee Guests", href: "/admin/committee" },
			{ label: "Thank-you Emails", href: "/admin/thank-you" },
			{ label: "Handovers", href: "/admin/handovers" },
			{ label: "Refunds", href: "/admin/refunds", count: "refunds" },
			{ label: "Door", href: "/admin/door" },
			{ label: "Staff", href: "/admin/staff" },
		],
	},
	{
		group: "Site",
		items: [
			{ label: "Programme", href: "/admin/programme" },
			{ label: "Sponsors", href: "/admin/sponsors" },
			{ label: "Promoters", href: "/admin/promoters" },
			{ label: "FAQ", href: "/admin/faq" },
			{ label: "Accommodation", href: "/admin/stay" },
			{ label: "Partner enquiries", href: "/admin/partners", count: "enquiries" },
		],
	},
	{
		group: "Records",
		items: [
			{ label: "Settings", href: "/admin/settings" },
			{ label: "Audit log", href: "/admin/audit" },
			{ label: "People (CSV)", href: "/admin/people.csv", download: true },
			{ label: "Guest list (CSV)", href: "/admin/guests.csv", download: true },
			{ label: "Room list (CSV)", href: "/admin/rooms.csv", download: true },
			{ label: "Free Workout Passes (CSV)", href: "/admin/sweat-passes.csv", download: true },
			{ label: "Promoters (CSV)", href: "/admin/promoters.csv", download: true },
		],
	},
];

/** The phone's bottom bar, before More. */
export const SHORTCUTS = [
	{ label: "Home", href: "/admin", icon: "home" },
	{ label: "People", href: "/admin/people", icon: "guests" },
	{ label: "Handovers", href: "/admin/handovers", icon: "handovers" },
	{ label: "Refunds", href: "/admin/refunds", icon: "refunds" },
] as const;

/** Whether `href` is the page at `path`, or the section it belongs to (a Guest's page is under Guests). */
export function isCurrent(href: string, path: string): boolean {
	const clean = path.replace(/\/+$/, "") || "/";
	if (href === "/admin") return clean === "/admin";
	// A Guest's page is reached from People.
	if (href === "/admin/people" && clean.startsWith("/admin/guests/")) return true;
	return clean === href || clean.startsWith(`${href}/`);
}

/** The to-do counts the menu shows beside Refunds and Partner enquiries. */
export interface MenuCounts {
	/** Payments still to refund by hand. */
	refunds: number;
	/** Partner enquiries no Admin has marked handled. */
	enquiries: number;
}

/** Both counts in one statement, for Admin pages other than the dashboard (which reads them in its own batch). */
export async function menuCounts(db: D1Database): Promise<MenuCounts> {
	const row = await db
		.prepare(
			`SELECT ${REFUNDS_TO_DO_SQL} AS refunds,
			        (SELECT COUNT(*) FROM partner_enquiries WHERE ${NOT_HANDLED_SQL}) AS enquiries`,
		)
		.first<MenuCounts>();
	return row ?? { refunds: 0, enquiries: 0 };
}
