import { naira } from "../money";
import { VENUE } from "../site";

/** The Ticket page for `code` on `origin` (see `linkOrigin`). The QR encodes this URL. */
export function ticketUrl(origin: string, code: string): string {
	return `${origin}/t/${code}`;
}

/** The first word of a name, as messages and buttons greet people. */
export function firstName(name: string): string {
	return name.trim().split(/\s+/)[0];
}

/** What the Rep sends: the Guest's first name and the Ticket link, last so it previews. */
export function ticketMessage(name: string, link: string): string {
	return `Hi ${firstName(name)}, here is your Fit Africa Fest ticket for Saturday 5 December at ${VENUE.shortName}. Show the QR code at the gate: ${link}`;
}

/** What staff send for a room added later (#11): the Paystack link, last so it previews. */
export function roomLinkMessage(name: string, link: string, amountKobo: number): string {
	return `Hi ${firstName(name)}, here is your link to pay ${naira(amountKobo)} for your Deluxe Suite at ${VENUE.shortName} on the night of Saturday 5 December: ${link}`;
}

/**
 * What a holder saves to their own WhatsApp or sends on from their Ticket or
 * Sweat Pass page: no greeting, since it may go to themselves or anyone.
 */
export function shareMessage(link: string, holds: "ticket" | "sweat-pass"): string {
	const what = holds === "ticket" ? "ticket" : "Free Workout Pass";
	return `Fit Africa Fest ${what} for Saturday 5 December at ${VENUE.shortName}. Show the QR code at the gate: ${link}`;
}

/**
 * A click-to-chat link that opens the sender's own WhatsApp with `text` typed
 * in: on a chat with `phone` (international digits, from `normalisePhone`), or,
 * with no phone, on WhatsApp's own list of contacts to choose from.
 * The text is encoded here, once, so spaces are never double-encoded.
 */
export function whatsappShareLink(phone: string | null, text: string): string {
	return `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`;
}

/**
 * What an Admin sends a committee member (ADR 0008): every one of their
 * guests' Ticket links, numbered as the Tickets are named, last so they preview.
 */
export function committeeMessage(member: string, links: string[]): string {
	const tickets = links.length === 1 ? "here is your 1 guest ticket" : `here are your ${links.length} guest tickets`;
	return [
		`Hi ${firstName(member)}, ${tickets} for Fit Africa Fest on Saturday 5 December at ${VENUE.shortName}.`,
		"Send each guest one link. It opens their QR code, which gets them into the Morning Workout and The Rave.",
		...links.map((link, i) => `${i + 1}. ${link}`),
	].join("\n");
}
