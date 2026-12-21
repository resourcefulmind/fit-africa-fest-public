import { sendEmail } from "../email/quota";
import type { EmailSender } from "../email/sender";
import { thankYouEmail, type ThankYouEmailFor } from "../email/thank-you-email";
import { CONTACT_EMAIL } from "../site";
import { thankYouRecipients, type ThankYouRecipient } from "./recipients";

/** Whether `link` is a Google Drive link, the only kind the photos are shared by. */
export function isDriveLink(link: string): boolean {
	const value = link.trim();
	if (!value.startsWith("https://drive.google.com/")) return false;
	try {
		return new URL(value).hostname === "drive.google.com";
	} catch {
		return false;
	}
}

export type QueueResult = { ok: true; queued: number; skipped: number } | { ok: false; reason: "drive-link" };

/** Rows per `json_each` insert: well inside D1's statement and parameter limits. */
const ROWS_PER_INSERT = 150;

/**
 * Send to everyone: writes one `thank_you_emails` row per address with the
 * values its email is sent with, and queues an email for each one not in
 * `skip`. An address that already has a row is left alone, so a second press
 * queues nothing. One D1 batch, so a refused write leaves nothing half-queued.
 */
export async function queueThankYouEmails(
	db: D1Database,
	input: { driveLink: string; skip: readonly string[]; adminId: number },
	now: number,
): Promise<QueueResult> {
	const driveLink = input.driveLink.trim();
	if (!isDriveLink(driveLink)) return { ok: false, reason: "drive-link" };
	const skip = new Set(input.skip.map((email) => email.trim().toLowerCase()));
	const recipients = await thankYouRecipients(db);

	const insert = (rows: ThankYouRecipient[], skipped: 0 | 1) =>
		chunk(rows, ROWS_PER_INSERT).map((part) =>
			db
				.prepare(
					`INSERT INTO thank_you_emails (email, version, audience, name, children, also_rave, gate_at, morning_place,
					                               signed_up_at, mailing_list, drive_link, skipped, queued_by, queued_at)
					 SELECT json_extract(value, '$.email'), json_extract(value, '$.version'), json_extract(value, '$.audience'),
					        json_extract(value, '$.name'), json(json_extract(value, '$.children')), json_extract(value, '$.alsoRave'),
					        json_extract(value, '$.gateAt'), json_extract(value, '$.morningPlace'), json_extract(value, '$.signedUpAt'),
					        json_extract(value, '$.mailingList'), ?2, ?3, ?4, ?5
					   FROM json_each(?1) WHERE true
					 ON CONFLICT (email) DO NOTHING`,
				)
				.bind(
					JSON.stringify(part.map((r) => ({ ...r, children: JSON.stringify(r.children), alsoRave: r.alsoRave ? 1 : 0, mailingList: r.mailingList ? 1 : 0 }))),
					driveLink,
					skipped,
					input.adminId,
					now,
				),
		);
	const toSend = insert(recipients.filter((r) => !skip.has(r.email)), 0);
	const toSkip = insert(recipients.filter((r) => skip.has(r.email)), 1);
	const results = await db.batch([
		...toSend,
		...toSkip,
		db
			.prepare(
				`INSERT INTO outbox (channel, thank_you_email, template, status, attempts, send_after, created_at)
				 SELECT 'email', ty.email, 'thank_you', 'pending', 0, ?1, ?1
				   FROM thank_you_emails ty
				  WHERE ty.skipped = 0 AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.thank_you_email = ty.email)
				  ORDER BY ty.version, ty.email`,
			)
			.bind(now),
	]);
	const changes = (from: number, count: number) => results.slice(from, from + count).reduce((sum, r) => sum + r.meta.changes, 0);
	return { ok: true, queued: changes(0, toSend.length), skipped: changes(toSend.length, toSkip.length) };
}

export type ThankYouState = "waiting" | "sent" | "failed" | "skipped";

export interface ThankYouStatus {
	email: string;
	name: string;
	version: ThankYouRecipient["version"];
	state: ThankYouState;
}

/** Every address that was sent to or skipped, and where its email stands, A first, then B, then C. */
export async function thankYouStatus(db: D1Database): Promise<ThankYouStatus[]> {
	const { results } = await db
		.prepare(
			`SELECT ty.email, ty.name, ty.version,
			        CASE WHEN ty.skipped = 1 THEN 'skipped'
			             ELSE (SELECT CASE o.status WHEN 'sent' THEN 'sent' WHEN 'failed' THEN 'failed' ELSE 'waiting' END
			                     FROM outbox o WHERE o.thank_you_email = ty.email ORDER BY o.id DESC LIMIT 1) END AS state
			   FROM thank_you_emails ty
			  ORDER BY ty.version, ty.email`,
		)
		.all<ThankYouStatus>();
	return results;
}

const at = (iso: string) => Date.parse(iso);

/** One of each version, with made-up values, for reading before anyone else is sent one. */
const TEST_BATCH: [label: string, values: ThankYouEmailFor][] = [
	["A", { version: "A", audience: "adult", name: "Ada", children: [], alsoRave: false, gateAt: at("2026-12-05T07:43:00+01:00"), morningPlace: 38, signedUpAt: at("2026-11-26T23:14:00+01:00"), mailingList: true }],
	["A, after party and a child", { version: "A", audience: "adult", name: "Femi", children: ["Tobi"], alsoRave: true, gateAt: at("2026-12-05T08:05:00+01:00"), morningPlace: 61, signedUpAt: null, mailingList: false }],
	["A, child", { version: "A", audience: "child", name: "Lanre and Kemi", children: [], alsoRave: false, gateAt: at("2026-12-05T09:00:00+01:00"), morningPlace: 120, signedUpAt: at("2026-11-20T18:30:00+01:00"), mailingList: false }],
	["B", { version: "B", audience: "adult", name: "Chidi", children: [], alsoRave: false, gateAt: at("2026-12-05T22:15:00+01:00"), morningPlace: null, signedUpAt: null, mailingList: true }],
	["C", { version: "C", audience: "adult", name: "Dupe", children: [], alsoRave: false, gateAt: null, morningPlace: null, signedUpAt: at("2026-11-26T23:14:00+01:00"), mailingList: false }],
	["C, child", { version: "C", audience: "child", name: "Tobi and Ada", children: [], alsoRave: false, gateAt: null, morningPlace: null, signedUpAt: at("2026-12-01T07:02:00+01:00"), mailingList: false }],
	["C, Ticket holder", { version: "C", audience: "ticket", name: "Emeka", children: [], alsoRave: false, gateAt: null, morningPlace: null, signedUpAt: null, mailingList: false }],
];

export type TestBatchResult = { ok: true; sent: number } | { ok: false; reason: "drive-link" | "quota" | "failed"; sent: number };

/** Sends one email of each version to `hello@`, subjects marked "[Test ...]", straight away within today's quota. */
export async function sendThankYouTestBatch(
	deps: { db: D1Database; sender: EmailSender },
	driveLink: string,
	now: number,
): Promise<TestBatchResult> {
	const link = driveLink.trim();
	if (!isDriveLink(link)) return { ok: false, reason: "drive-link", sent: 0 };
	let sent = 0;
	for (const [label, values] of TEST_BATCH) {
		const email = thankYouEmail(values, link);
		const outcome = await sendEmail(
			deps,
			{ to: CONTACT_EMAIL, replyTo: CONTACT_EMAIL, subject: `[Test ${label}] ${email.subject}`, html: email.html, text: email.text },
			{ template: "thank_you_test", now },
		);
		if (outcome !== "sent") return { ok: false, reason: outcome, sent };
		sent++;
	}
	return { ok: true, sent };
}

function chunk<T>(items: T[], size: number): T[][] {
	const parts: T[][] = [];
	for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
	return parts;
}
