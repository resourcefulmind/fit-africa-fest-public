// Cron Trigger jobs. Plain functions of (env, now) so tests call them
// directly; `src/worker.ts` dispatches to them by cron expression.
import { deleteExpiredSignIns } from "../lib/auth/cleanup";
import { emailSenderFor, type EmailSender } from "../lib/email/sender";
import { expireHolds } from "../lib/online/hold";
import { drainEmailOutbox } from "../lib/outbox/email";
import { drainWhatsappOutbox } from "../lib/outbox/whatsapp";
import { whatsappFrom, type WhatsappConfig } from "../lib/whatsapp/cloud-api";

/** The every-minute Cron Trigger (wrangler.jsonc `triggers.crons`). */
export const EVERY_MINUTE = "* * * * *";

export interface MinuteJobOptions {
	/** Defaults to Resend, or the logging sender without RESEND_API_KEY. */
	sender?: EmailSender;
	log?: (line: string) => void;
	/** Defaults to the Worker secrets; null means WhatsApp messages wait. */
	whatsapp?: WhatsappConfig | null;
}

/**
 * Every minute: expire unpaid Holds, drain the Ticket email outbox and the
 * WhatsApp outbox, and delete expired sign-ins. Guests' details are kept
 * (spec: Design > Data retention), so nothing here deletes them.
 */
export async function runMinuteJobs(
	env: Pick<Cloudflare.Env, "DB" | "SITE_URL" | "RESEND_API_KEY" | "WHATSAPP_TOKEN" | "WHATSAPP_PHONE_NUMBER_ID">,
	now: number,
	options: MinuteJobOptions = {},
): Promise<void> {
	const log = options.log ?? console.log;
	const sender = options.sender ?? emailSenderFor(env, { log });

	const expired = await expireHolds(env.DB, now);
	if (expired > 0) log(`[holds] expired ${expired}`);

	// A cron run has no request, so Ticket links need SITE_URL. Staging leaves
	// it empty (links follow the request host there), so emails wait.
	const origin = env.SITE_URL?.trim() ? new URL(env.SITE_URL).origin : null;
	if (origin === null) log("[outbox] SITE_URL is unset, so Ticket emails wait");
	else {
		const summary = await drainEmailOutbox({ db: env.DB, sender, origin }, now);
		if (summary.sent + summary.deferred + summary.retrying + summary.failed > 0) {
			log(`[outbox] email ${JSON.stringify(summary)}`);
		}
	}

	// Until Meta's keys are set, WhatsApp messages wait in the outbox, backlog included.
	const whatsapp = options.whatsapp === undefined ? whatsappFrom(env) : options.whatsapp;
	if (whatsapp !== null) {
		const summary = await drainWhatsappOutbox({ db: env.DB, whatsapp }, now);
		if (summary.sent + summary.held + summary.retrying + summary.failed > 0) {
			log(`[outbox] whatsapp ${JSON.stringify(summary)}`);
		}
	}

	await deleteExpiredSignIns(env.DB, now);
}
