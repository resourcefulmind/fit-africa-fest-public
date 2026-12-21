/**
 * The one way this app sends email. With RESEND_API_KEY set it posts to
 * Resend; without it (local dev, tests, before the Resend account exists) it
 * logs the message instead, so a sign-in link can be copied from the log.
 * Callers go through `sendEmail` in `./quota`, which counts every send
 * against the shared Resend daily quota.
 */

export interface EmailAttachment {
	filename: string;
	/** Base64. */
	content: string;
	content_type?: string;
	/** Referenced from the HTML as `cid:<content_id>`. */
	content_id?: string;
}

export interface EmailMessage {
	to: string;
	subject: string;
	html: string;
	/** Always sent alongside the HTML; never left for Resend to generate. */
	text: string;
	/** Resend remembers it for 24 hours; one key per send attempt. */
	idempotencyKey: string;
	attachments?: EmailAttachment[];
	/** Where replies go when it is not the sending address; Thank-you Emails ask for replies. */
	replyTo?: string;
}

export type SendResult =
	| { ok: true; id: string }
	| { ok: false; status: number; name?: string; retryAfter?: string | null };

export interface EmailSender {
	send(message: EmailMessage): Promise<SendResult>;
}

export const FROM = "Fit Africa Fest <tickets@fitafricafest.com>";

interface SenderOptions {
	fetch?: typeof fetch;
	log?: (line: string) => void;
}

/** Picks Resend when a key is configured, otherwise the logging sender. */
export function emailSenderFor(config: { RESEND_API_KEY?: string }, options: SenderOptions = {}): EmailSender {
	const key = config.RESEND_API_KEY?.trim();
	return key ? resendSender(key, options.fetch ?? fetch) : logSender(options.log ?? console.log);
}

function resendSender(apiKey: string, fetcher: typeof fetch): EmailSender {
	return {
		async send(message) {
			const response = await fetcher("https://api.resend.com/emails", {
				method: "POST",
				headers: {
					Authorization: `Bearer ${apiKey}`,
					"Content-Type": "application/json",
					"Idempotency-Key": message.idempotencyKey,
				},
				body: JSON.stringify({
					from: FROM,
					to: [message.to],
					subject: message.subject,
					html: message.html,
					text: message.text,
					attachments: message.attachments,
					...(message.replyTo ? { reply_to: message.replyTo } : {}),
				}),
			});
			if (response.ok) return { ok: true, id: ((await response.json()) as { id: string }).id };
			const error = (await response.json().catch(() => ({}))) as { name?: string };
			return { ok: false, status: response.status, name: error.name, retryAfter: response.headers.get("retry-after") };
		},
	};
}

function logSender(log: (line: string) => void): EmailSender {
	return {
		async send(message) {
			log(`[email not sent: RESEND_API_KEY is unset] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`);
			return { ok: true, id: `logged-${message.idempotencyKey}` };
		},
	};
}
