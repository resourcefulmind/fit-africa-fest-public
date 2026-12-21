/**
 * How a Promoter Code is written, with no server imports, so the Admin form's
 * hint in the browser makes the same code the server will save.
 */

/** `typed` is how much of a code a Guest or Rep may type before it is read: longer than any code, so a typo never matches. */
export const PROMOTER_LIMITS = { name: 100, code: 12, typed: 40, contactName: 100, notes: 500, maxPercent: 50 } as const;

/** Text as a code: A to Z and 0 to 9 in capitals, accents dropped. */
export function asCode(text: string): string {
	return text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toUpperCase()
		.replace(/[^A-Z0-9]/g, "");
}

/** A Promoter Code from a name or a code an Admin typed: `asCode`, at most 12. */
export function promoterCodeFrom(name: string): string {
	return asCode(name).slice(0, PROMOTER_LIMITS.code);
}
