import { describe, expect, it } from "vitest";
import { normalisePhone } from "../../src/lib/phone";
import { isTicketCode, newTicketCode } from "../../src/lib/sales/ticket-code";
import { roomLinkMessage, shareMessage, ticketMessage, ticketUrl, whatsappShareLink } from "../../src/lib/sales/whatsapp";

describe("normalisePhone", () => {
	it.each([
		["0803 123 4567", "2348031234567"],
		["08031234567", "2348031234567"],
		["+234 803 123 4567", "2348031234567"],
		["234-803-123-4567", "2348031234567"],
		["(0809) 123 4567", "2348091234567"],
		["803 123 4567", "2348031234567"],
		["0701 234 5678", "2347012345678"],
		["0911 234 5678", "2349112345678"],
		["+44 7700 900123", "447700900123"],
		["+1 (212) 555-0100", "12125550100"],
	])("reads %s as %s", (input, expected) => {
		expect(normalisePhone(input)).toBe(expected);
	});

	it.each(["", "0803 123", "080312345678", "0603 123 4567", "+234 603 123 4567", "+0 123 4567 890", "+12345", "call me", "0803 123 4567 ext 2"])(
		"refuses %j",
		(input) => {
			expect(normalisePhone(input)).toBeNull();
		},
	);
});

describe("the Ticket link and WhatsApp button", () => {
	const code = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

	it("links to the Ticket page on the given origin", () => {
		expect(ticketUrl("https://fitafricafest.com", code)).toBe("https://fitafricafest.com/t/ABCDEFGHIJKLMNOPQRSTUVWXYZ");
	});

	it("opens a WhatsApp chat with the Guest, the Ticket link ready to send", () => {
		const text = ticketMessage("Kemi Test", ticketUrl("https://fitafricafest.com", code));

		expect(text).toBe(
			"Hi Kemi, here is your Fit Africa Fest ticket for Saturday 5 December at Welcome Centre. Show the QR code at the gate: https://fitafricafest.com/t/ABCDEFGHIJKLMNOPQRSTUVWXYZ",
		);
		expect(whatsappShareLink("2348031234567", text)).toBe(
			"https://wa.me/2348031234567?text=Hi%20Kemi%2C%20here%20is%20your%20Fit%20Africa%20Fest%20ticket%20for%20Saturday%205%20December%20at%20Welcome%20Centre.%20Show%20the%20QR%20code%20at%20the%20gate%3A%20https%3A%2F%2Ffitafricafest.com%2Ft%2FABCDEFGHIJKLMNOPQRSTUVWXYZ",
		);
	});

	it("with no phone, opens WhatsApp's list of contacts with the holder's own message, naming a Sweat Pass as one", () => {
		const link = ticketUrl("https://fitafricafest.com", code);

		expect(shareMessage(link, "ticket")).toBe(
			"Fit Africa Fest ticket for Saturday 5 December at Welcome Centre. Show the QR code at the gate: https://fitafricafest.com/t/ABCDEFGHIJKLMNOPQRSTUVWXYZ",
		);
		expect(shareMessage(link, "sweat-pass")).toBe(
			"Fit Africa Fest Free Workout Pass for Saturday 5 December at Welcome Centre. Show the QR code at the gate: https://fitafricafest.com/t/ABCDEFGHIJKLMNOPQRSTUVWXYZ",
		);
		expect(whatsappShareLink(null, "Fit Africa Fest ticket: https://fitafricafest.com/t/ABC")).toBe(
			"https://wa.me/?text=Fit%20Africa%20Fest%20ticket%3A%20https%3A%2F%2Ffitafricafest.com%2Ft%2FABC",
		);
	});
});

describe("Ticket codes", () => {
	it("are 26 base32 characters carrying 128 random bits, and do not repeat", () => {
		const codes = Array.from({ length: 2000 }, newTicketCode);

		for (const code of codes) expect(isTicketCode(code), code).toBe(true);
		expect(new Set(codes).size).toBe(codes.length);
		// The 26th character holds the last 3 bits padded with 2 zero bits, so it
		// is always one of the 8 symbols whose low two bits are 0.
		expect(new Set(codes.map((c) => c[25])).size).toBe(8);
		// Every symbol appears somewhere in the first 25 characters.
		expect(new Set(codes.join("").replace(/(.{25})./g, "$1")).size).toBe(32);
	});

	it("are recognised only in their exact form", () => {
		expect(isTicketCode("ABCDEFGHIJKLMNOPQRSTUVWXYZ")).toBe(true);
		expect(isTicketCode("abcdefghijklmnopqrstuvwxyz")).toBe(false);
		expect(isTicketCode("ABCDEFGHIJKLMNOPQRSTUVWXY")).toBe(false);
		expect(isTicketCode("ABCDEFGHIJKLMNOPQRSTUVWXY1")).toBe(false);
	});
});

describe("roomLinkMessage", () => {
	it("names the room, the price and the night, with the Paystack link last so it previews", () => {
		expect(roomLinkMessage("Kemi Test", "https://checkout.paystack.com/abc", 5000000)).toBe(
			"Hi Kemi, here is your link to pay ₦50,000 for your Deluxe Suite at Welcome Centre on the night of Saturday 5 December: https://checkout.paystack.com/abc",
		);
	});
});
