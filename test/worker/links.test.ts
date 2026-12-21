import { describe, expect, it } from "vitest";
import { linkPieces } from "../../src/lib/content/links";

describe("links in Admin-written text", () => {
	it("links an email address, leaving the full stop after it as text", () => {
		expect(linkPieces("Email hello@fitafricafest.com, or ask the Rep.")).toEqual([
			{ text: "Email " },
			{ text: "hello@fitafricafest.com", href: "mailto:hello@fitafricafest.com" },
			{ text: ", or ask the Rep." },
		]);
	});

	it("links a mention of one of our pages to it", () => {
		expect(linkPieces("A room costs extra: see the Stay page.")).toEqual([
			{ text: "A room costs extra: see the " },
			{ text: "Stay page", href: "/stay" },
			{ text: "." },
		]);
		expect(linkPieces("The Programme page has the details, and Terms and Privacy the rest.")).toEqual([
			{ text: "The " },
			{ text: "Programme page", href: "/programme" },
			{ text: " has the details, and " },
			{ text: "Terms and Privacy", href: "/terms" },
			{ text: " the rest." },
		]);
	});

	it("keeps our own addresses on the site and gives others https", () => {
		expect(linkPieces("Book at fitafricafest.com/register.")).toEqual([
			{ text: "Book at " },
			{ text: "fitafricafest.com/register", href: "/register" },
			{ text: "." },
		]);
		expect(linkPieces("Message us on wa.me/2348030000000 or see https://example.com/map?x=1).")).toEqual([
			{ text: "Message us on " },
			{ text: "wa.me/2348030000000", href: "https://wa.me/2348030000000" },
			{ text: " or see " },
			{ text: "https://example.com/map?x=1", href: "https://example.com/map?x=1" },
			{ text: ")." },
		]);
	});

	it("leaves text with nothing to link, and markup, as plain text", () => {
		expect(linkPieces("Bring photo ID.")).toEqual([{ text: "Bring photo ID." }]);
		expect(linkPieces('<a href="x">not a link</a>')).toEqual([{ text: '<a href="x">not a link</a>' }]);
		expect(linkPieces("the stay page")).toEqual([{ text: "the stay page" }]);
	});
});
