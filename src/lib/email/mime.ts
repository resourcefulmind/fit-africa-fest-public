/**
 * A plain-text email as raw MIME, for the Email Routing `send_email` binding,
 * which takes the message as one RFC 5322 string. Small on purpose: one text
 * part, UTF-8, base64 body, so nothing anyone typed can break out of a header
 * or the body.
 */

export interface TextEmail {
	from: { name: string; address: string };
	to: string;
	replyTo?: string;
	subject: string;
	text: string;
	/** The domain for the Message-ID. */
	domain: string;
}

const encoder = new TextEncoder();

function base64(text: string): string {
	let binary = "";
	for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
	return btoa(binary);
}

/** One line, at most `max` characters: CR, LF and other control characters become spaces. */
export function headerSafe(value: string, max = 200): string {
	return value
		.replace(/[\u0000-\u001f\u007f]+/g, " ")
		.replace(/\s{2,}/g, " ")
		.trim()
		.slice(0, max);
}

/** A header value as is when it is plain ASCII, otherwise as an RFC 2047 encoded word. */
function word(value: string): string {
	const safe = headerSafe(value);
	return /^[\x20-\x7e]*$/.test(safe) ? safe : `=?UTF-8?B?${base64(safe)}?=`;
}

/** A bare address with nothing that could start another header or address. */
function address(value: string): string {
	const safe = headerSafe(value, 254);
	if (/[\s<>(),;:"\\]/.test(safe)) throw new Error("not a single email address");
	return safe;
}

export function textEmail(email: TextEmail): string {
	const display = word(email.from.name).replace(/["\\]/g, "");
	const headers = [
		`From: ${display} <${address(email.from.address)}>`,
		`To: ${address(email.to)}`,
		...(email.replyTo ? [`Reply-To: ${address(email.replyTo)}`] : []),
		`Subject: ${word(email.subject)}`,
		`Message-ID: <${crypto.randomUUID()}@${email.domain}>`,
		`Date: ${new Date().toUTCString()}`,
		"MIME-Version: 1.0",
		'Content-Type: text/plain; charset="UTF-8"',
		"Content-Transfer-Encoding: base64",
	];
	const body = base64(email.text.replace(/\r?\n/g, "\r\n")).replace(/.{1,76}/g, "$&\r\n");
	return `${headers.join("\r\n")}\r\n\r\n${body}`;
}
