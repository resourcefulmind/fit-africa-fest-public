const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * A new Ticket code: 128 random bits as RFC 4648 base32 without padding,
 * 26 characters from A-Z and 2-7. It is URL-safe as it stands, and the
 * Ticket page is `/t/<code>`.
 */
export function newTicketCode(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	let bits = 0;
	let value = 0;
	let out = "";
	for (const byte of bytes) {
		value = ((value << 8) | byte) & 0xfff;
		bits += 8;
		while (bits >= 5) {
			out += ALPHABET[(value >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}
	// 128 bits leave 3 over: pad them with zeros into a 26th character.
	if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
	return out;
}

/** True for a well-formed Ticket code; check this before any lookup. */
export function isTicketCode(value: string): boolean {
	return /^[A-Z2-7]{26}$/.test(value);
}
