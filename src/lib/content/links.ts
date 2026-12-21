import { PAGES, REGISTER_PATH, SITE_ORIGIN, TERMS_PATH } from "../site";

/**
 * Admin-written text (FAQ answers, Stay's directions) as plain text and links,
 * so an email address, a web address or a mention of one of our pages ("the
 * Stay page") can be tapped without the Admin writing any markup. The text is
 * never treated as HTML: each piece is rendered as text or as one link.
 */
export type TextPiece = { text: string } | { text: string; href: string };

/** Our pages by the words that name them in a sentence. Longest first, so "Terms and Privacy" wins over "Terms". */
const PAGE_NAMES: [string, string][] = (
	[
		...PAGES.map((p): [string, string] => [`${p.name} page`, p.href]),
		// The page was called Stay until 5 Nov 2026; Admin text written before then still links.
		["Stay page", "/stay"],
		["Register page", REGISTER_PATH],
		["Terms and Privacy", TERMS_PATH],
		["Terms page", TERMS_PATH],
	] satisfies [string, string][]
).sort((a, b) => b[0].length - a[0].length);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const EMAIL = String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`;
const URL_TEXT = String.raw`(?:https?:\/\/|www\.|wa\.me\/|fitafricafest\.com\b)[^\s<>"]*`;
const PAGE = PAGE_NAMES.map(([name]) => escape(name)).join("|");
const PATTERN = new RegExp(`(${EMAIL})|(${URL_TEXT})|\\b(${PAGE})\\b`, "g");

/** A sentence's closing punctuation is not part of the address before it. */
const TRAILING = /[.,;:!?)]+$/;

export function linkPieces(text: string): TextPiece[] {
	const pieces: TextPiece[] = [];
	let at = 0;
	for (const match of text.matchAll(PATTERN)) {
		const [whole, email, url, page] = match;
		const trailing = email || url ? (TRAILING.exec(whole)?.[0] ?? "") : "";
		const linked = whole.slice(0, whole.length - trailing.length);
		if (match.index > at) pieces.push({ text: text.slice(at, match.index) });
		if (email) pieces.push({ text: linked, href: `mailto:${linked}` });
		else if (url) {
			const href = urlHref(linked);
			pieces.push(href === null ? { text: linked } : { text: linked, href });
		} else pieces.push({ text: linked, href: PAGE_NAMES.find(([name]) => name === page)![1] });
		at = match.index + linked.length;
	}
	if (at < text.length) pieces.push({ text: text.slice(at) });
	return pieces;
}

/** A typed address as a link: our own site's pages stay relative, anything else gets `https://`. Null when it is not a real address. */
function urlHref(text: string): string | null {
	const absolute = /^https?:\/\//i.test(text) ? text : `https://${text}`;
	if (!URL.canParse(absolute)) return null;
	const url = new URL(absolute);
	if (url.origin === SITE_ORIGIN || url.origin === "https://www.fitafricafest.com") return `${url.pathname}${url.search}${url.hash}`;
	return url.href;
}
