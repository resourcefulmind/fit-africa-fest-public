/**
 * A phone number as international digits without '+', the form WhatsApp
 * (`wa.me`, the Cloud API) and the Door's last-four search need, or null when
 * it is not a number we can use.
 *
 * Nigerian numbers may be typed the domestic way (`0803 123 4567`), with the
 * country code (`+234 803 123 4567`, `2348031234567`) or without the leading
 * zero (`803 123 4567`); all become `2348031234567`, and must be a mobile
 * number (234 then 70, 80, 81, 90 or 91). A number from another country must
 * start with `+` (or `00`) and its country code.
 */
export function normalisePhone(input: string): string | null {
	let digits = input.trim().replace(/[\s().-]/g, "");
	if (!/^(\+|00)?\d+$/.test(digits)) return null;

	let international = false;
	if (digits.startsWith("+")) [digits, international] = [digits.slice(1), true];
	else if (digits.startsWith("00")) [digits, international] = [digits.slice(2), true];
	else if (digits.length === 11 && digits.startsWith("0")) digits = `234${digits.slice(1)}`;
	else if (digits.length === 10 && /^[789]/.test(digits)) digits = `234${digits}`;

	if (digits.startsWith("234")) return /^234[789][01]\d{8}$/.test(digits) ? digits : null;
	// E.164: a country code that does not start with 0, at most 15 digits.
	return international && /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}
