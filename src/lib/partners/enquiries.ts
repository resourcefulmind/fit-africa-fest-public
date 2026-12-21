import { auditAfter } from "../audit";
import { headerSafe, textEmail } from "../email/mime";
import { normalisePhone } from "../phone";

/**
 * Partner enquiries (spec: Decisions > Partner enquiries): stored for Admins
 * first, then emailed through Cloudflare Email Routing to the addresses held
 * in `site_settings`. A failed email never loses an enquiry; it stays listed
 * on /admin/partners with what went wrong, and can be sent again.
 */

/** Email Routing sends only from an address on a domain it routes. */
export const ENQUIRY_SENDER = "partners@fitafricafest.com";
const SENDER_NAME = "Fit Africa Fest";
const DOMAIN = "fitafricafest.com";

export const ENQUIRY_KINDS = {
	sponsor: "Sponsor (cash, goods, drinks or services)",
	vendor: "Vendor stall",
	other: "Something else",
} as const;

/** The same choices in a word or two, for the team email's subject line. */
const KIND_SHORT: Record<keyof typeof ENQUIRY_KINDS, string> = { sponsor: "Sponsor", vendor: "Vendor stall", other: "Something else" };
export type EnquiryKind = keyof typeof ENQUIRY_KINDS;

export const ENQUIRY_LIMITS = { name: 100, email: 254, phone: 30, organisation: 120, message: 2000 } as const;

/** At most this many addresses get each enquiry. */
export const MAX_RECIPIENTS = 5;

/** An attempt still `sending` after this long is taken to have died, so it may be tried again. */
const STALE_ATTEMPT_MS = 10 * 60_000;

const EMAIL = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;

export type EmailStatus = "pending" | "sending" | "sent" | "failed" | "not-sent";

export interface EnquiryInput {
	name: string | null;
	email: string | null;
	phone: string | null;
	organisation: string | null;
	kind: string | null;
	message: string | null;
}

export type EnquiryField = "name" | "email" | "phone" | "organisation" | "kind" | "message";

export interface Enquiry {
	id: number;
	name: string;
	email: string;
	/** International digits without '+', or null. */
	phone: string | null;
	organisation: string | null;
	kind: EnquiryKind;
	message: string;
	createdAt: number;
	emailStatus: EmailStatus;
	emailedAt: number | null;
	emailError: string | null;
	/** Set once an Admin has marked it handled; until then it counts as new on the dashboard. */
	handled: { at: number; byName: string } | null;
}

/** What the Email Routing binding needs: the envelope and the raw MIME message. */
export interface PartnerMailer {
	send(message: { from: string; to: string; raw: string }): Promise<void>;
}

/** The mailer behind the `SEND_EMAIL` binding. */
export function emailRoutingMailer(binding: SendEmail, EmailMessage: new (from: string, to: string, raw: string) => EmailMessage): PartnerMailer {
	return {
		async send({ from, to, raw }) {
			await binding.send(new EmailMessage(from, to, raw));
		},
	};
}

const trimmed = (value: string | null) => (value ?? "").trim();

type Valid = Omit<Enquiry, "id" | "createdAt" | "emailStatus" | "emailedAt" | "emailError" | "handled">;

function validate(input: EnquiryInput): { ok: true; value: Valid } | { ok: false; fields: EnquiryField[] } {
	const fields: EnquiryField[] = [];
	const name = trimmed(input.name);
	const email = trimmed(input.email).toLowerCase();
	const phoneText = trimmed(input.phone);
	const organisation = trimmed(input.organisation);
	const kind = trimmed(input.kind);
	const message = trimmed(input.message);

	if (name.length === 0 || name.length > ENQUIRY_LIMITS.name) fields.push("name");
	if (!EMAIL.test(email) || email.length > ENQUIRY_LIMITS.email) fields.push("email");
	const phone = phoneText.length === 0 ? null : phoneText.length <= ENQUIRY_LIMITS.phone ? normalisePhone(phoneText) : null;
	if (phoneText.length > 0 && phone === null) fields.push("phone");
	if (organisation.length > ENQUIRY_LIMITS.organisation) fields.push("organisation");
	if (!Object.hasOwn(ENQUIRY_KINDS, kind)) fields.push("kind");
	if (message.length === 0 || message.length > ENQUIRY_LIMITS.message) fields.push("message");

	if (fields.length > 0) return { ok: false, fields };
	return { ok: true, value: { name, email, phone, organisation: organisation || null, kind: kind as EnquiryKind, message } };
}

/** The fields an enquiry got wrong, so a form can say so before spending its Turnstile token. */
export function enquiryProblems(input: EnquiryInput): EnquiryField[] {
	const valid = validate(input);
	return valid.ok ? [] : valid.fields;
}

/** Stores an enquiry, ready to be emailed. Nothing is stored when a field is wrong. */
export async function receiveEnquiry(
	db: D1Database,
	input: EnquiryInput,
	now: number,
): Promise<{ ok: true; id: number } | { ok: false; fields: EnquiryField[] }> {
	const valid = validate(input);
	if (!valid.ok) return valid;
	const { name, email, phone, organisation, kind, message } = valid.value;
	const row = await db
		.prepare(
			`INSERT INTO partner_enquiries (name, email, phone, organisation, kind, message, created_at)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`,
		)
		.bind(name, email, phone, organisation, kind, message, now)
		.first<{ id: number }>();
	return { ok: true, id: row!.id };
}

/** Every enquiry, newest first. */
export async function listEnquiries(db: D1Database): Promise<Enquiry[]> {
	const { results } = await db
		.prepare(
			`SELECT e.id, e.name, e.email, e.phone, e.organisation, e.kind, e.message, e.created_at AS createdAt,
			        e.email_status AS emailStatus, e.emailed_at AS emailedAt, e.email_error AS emailError,
			        e.handled_at AS handledAt, s.name AS handledByName
			   FROM partner_enquiries e LEFT JOIN staff s ON s.id = e.handled_by
			  ORDER BY e.created_at DESC, e.id DESC`,
		)
		.all<Omit<Enquiry, "handled"> & { handledAt: number | null; handledByName: string | null }>();
	return results.map(({ handledAt, handledByName, ...row }) => ({
		...row,
		handled: handledAt === null ? null : { at: handledAt, byName: handledByName ?? "" },
	}));
}

/** Partner enquiries no Admin has marked handled yet, as one SQL condition over `partner_enquiries`. */
export const NOT_HANDLED_SQL = "handled_at IS NULL";

export type MarkHandledResult =
	| { ok: true }
	/** Someone had already marked it: nothing was written again. */
	| { ok: false; reason: "already-handled" }
	/** Not an active Admin. */
	| { ok: false; reason: "forbidden" }
	| { ok: false; reason: "not-found" };

/**
 * Records that an Admin has dealt with an enquiry, and logs it. One UPDATE
 * checks the Admin against `staff` (never the role the caller passes) and
 * that nobody has marked it yet, so a double tap writes once and logs once.
 */
export async function markEnquiryHandled(
	db: D1Database,
	id: number,
	admin: { id: number },
	now: number,
): Promise<MarkHandledResult> {
	const [marked] = await db.batch([
		db
			.prepare(
				`UPDATE partner_enquiries SET handled_at = ?2, handled_by = ?3
				  WHERE id = ?1 AND handled_at IS NULL
				    AND EXISTS (SELECT 1 FROM staff WHERE id = ?3 AND role = 'admin' AND active = 1)`,
			)
			.bind(id, now, admin.id),
		auditAfter(db, { by: admin.id, action: "enquiry.handled", subject: "enquiry", subjectId: id, now }),
	]);
	if (marked.meta.changes === 1) return { ok: true };

	// Nothing was written: say why.
	const [isAdmin, enquiry] = await db.batch<{ ok: number } | { handledAt: number | null }>([
		db.prepare(`SELECT 1 AS ok FROM staff WHERE id = ?1 AND role = 'admin' AND active = 1`).bind(admin.id),
		db.prepare(`SELECT handled_at AS handledAt FROM partner_enquiries WHERE id = ?1`).bind(id),
	]);
	if (isAdmin.results.length === 0) return { ok: false, reason: "forbidden" };
	if (enquiry.results.length === 0) return { ok: false, reason: "not-found" };
	return { ok: false, reason: "already-handled" };
}

/** The addresses enquiries are emailed to. */
export async function enquiryRecipients(db: D1Database): Promise<string[]> {
	const row = await db.prepare("SELECT enquiry_recipients AS list FROM site_settings WHERE id = 1").first<{ list: string }>();
	if (!row) throw new Error("site_settings row is missing: apply the D1 migrations");
	return JSON.parse(row.list);
}

/** Replaces the addresses, one per line; the audit log records who changed them and how many there are, not the addresses. */
export async function setEnquiryRecipients(
	db: D1Database,
	text: string,
	by: number,
	now: number,
): Promise<{ ok: true; recipients: string[] } | { ok: false; reason: "invalid"; bad: string[] } | { ok: false; reason: "too-many" }> {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const bad = lines.filter((line) => !EMAIL.test(line) || line.length > ENQUIRY_LIMITS.email);
	if (bad.length > 0) return { ok: false, reason: "invalid", bad };
	const recipients = [...new Set(lines.map((line) => line.toLowerCase()))];
	if (recipients.length > MAX_RECIPIENTS) return { ok: false, reason: "too-many" };

	await db.batch([
		db.prepare("UPDATE site_settings SET enquiry_recipients = ?1, updated_at = ?2 WHERE id = 1").bind(JSON.stringify(recipients), now),
		auditAfter(db, { by, action: "setting.changed", subject: "setting", subjectId: "enquiry_recipients", detail: { count: recipients.length }, now }),
	]);
	return { ok: true, recipients };
}

/**
 * Emails a stored enquiry to every address, one message each. Returns `busy`
 * when it was already sent or another attempt is under way, so a double tap
 * on "Send to the team again" never sends it twice.
 */
export async function emailEnquiry(
	deps: { db: D1Database; mailer: PartnerMailer },
	id: number,
	now: number,
): Promise<"sent" | "failed" | "not-sent" | "busy"> {
	const { db, mailer } = deps;
	const enquiry = await db
		.prepare(
			`UPDATE partner_enquiries SET email_status = 'sending', email_attempted_at = ?2
			  WHERE id = ?1
			    AND (email_status IN ('pending', 'failed', 'not-sent')
			         OR (email_status = 'sending' AND email_attempted_at < ?3))
			  RETURNING id, name, email, phone, organisation, kind, message, created_at AS createdAt`,
		)
		.bind(id, now, now - STALE_ATTEMPT_MS)
		.first<Enquiry>();
	if (enquiry === null) return "busy";

	const recipients = await enquiryRecipients(db);
	if (recipients.length === 0) {
		await finish(db, id, "not-sent", null, null);
		return "not-sent";
	}

	const errors: string[] = [];
	for (const to of recipients) {
		try {
			await mailer.send({ from: ENQUIRY_SENDER, to, raw: message(enquiry, to) });
		} catch (error) {
			const code = (error as { code?: unknown }).code;
			errors.push(`${to}: ${typeof code === "string" ? code : headerSafe(String((error as Error).message ?? error), 120)}`);
		}
	}
	if (errors.length > 0) {
		await finish(db, id, "failed", null, errors.join("; "));
		return "failed";
	}
	await finish(db, id, "sent", now, null);
	return "sent";
}

async function finish(db: D1Database, id: number, status: EmailStatus, emailedAt: number | null, error: string | null) {
	await db
		.prepare("UPDATE partner_enquiries SET email_status = ?2, emailed_at = ?3, email_error = ?4 WHERE id = ?1")
		.bind(id, status, emailedAt, error)
		.run();
}

function message(enquiry: Enquiry, to: string): string {
	const kind = ENQUIRY_KINDS[enquiry.kind];
	const lines = [
		`A new Partner enquiry from the Fit Africa Fest site.`,
		"",
		`Name: ${enquiry.name}`,
		`Email: ${enquiry.email}`,
		...(enquiry.phone ? [`Phone: +${enquiry.phone}`] : []),
		...(enquiry.organisation ? [`Organisation: ${enquiry.organisation}`] : []),
		`Interested as: ${kind}`,
		"",
		enquiry.message,
		"",
		"Reply to this email to answer them. Every enquiry is also listed in Admin under Partner enquiries.",
	];
	return textEmail({
		from: { name: SENDER_NAME, address: ENQUIRY_SENDER },
		to,
		replyTo: enquiry.email,
		subject: `Partner enquiry (${KIND_SHORT[enquiry.kind]}): ${enquiry.organisation ?? enquiry.name}`,
		text: lines.join("\n"),
		domain: DOMAIN,
	});
}
