/** Kobo as naira for display: 5000000 is "₦50,000". Kobo show only when present. */
export function naira(kobo: number): string {
	const value = kobo / 100;
	return `₦${value.toLocaleString("en-NG", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/**
 * Naira typed by a person, as kobo: "50,000", "₦50000" and "N50000.50" all
 * read. Commas must group thousands and kobo take at most two digits, so a
 * typo such as "60.000.00" or "6e4" is refused (null) rather than guessed.
 */
export function parseNaira(text: string): number | null {
	const match = /^[₦N]?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/i.exec(text.trim());
	if (match === null) return null;
	const kobo = Number(match[1].replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
	return Number.isSafeInteger(kobo) ? kobo : null;
}
