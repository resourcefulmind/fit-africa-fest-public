import { sendEmail, utcDayStart } from "../email/quota";
import type { EmailSender } from "../email/sender";
import { randomToken, sha256 } from "./crypto";
import type { StaffMember } from "./roles";
import { sessionEnd } from "./session";
import { bootstrapAdmins, findActiveStaff, normaliseEmail } from "./staff";

/** A sign-in link works once, within 15 minutes of being sent. */
export const LINK_LIFETIME_MS = 15 * 60 * 1000;

/**
 * Sign-in limits, counted exactly in D1 (a per-IP limiter on Workers is
 * per-location and approximate). Per address: 3 links in any 15 minutes and 6
 * in a UTC day, so nobody can flood one inbox. In all: 30 links in a UTC day,
 * so requests for staff addresses can never spend more than 30 of the 100
 * daily Resend emails that Ticket emails rely on.
 */
export const LINKS_PER_ADDRESS_PER_15_MIN = 3;
export const LINKS_PER_ADDRESS_PER_DAY = 6;
export const LINKS_PER_DAY = 30;

export interface SignInDeps {
	db: D1Database;
	sender: EmailSender;
	/** Origin the link points at, e.g. `https://fitafricafest.com`. */
	siteUrl: string;
	/** The BOOTSTRAP_ADMIN_EMAILS secret: comma-separated first Admins. */
	bootstrapAdminEmails?: string;
}

export type LinkRequest = "sent" | "not-staff" | "rate-limited" | "quota" | "failed";

/**
 * Emails a one-time sign-in link to `email` when it is on the staff
 * allowlist. The caller shows the same page whatever this returns, so the
 * allowlist cannot be probed.
 */
export async function requestSignInLink(deps: SignInDeps, email: string, now: number): Promise<LinkRequest> {
	const { db } = deps;
	const address = normaliseEmail(email);
	const bootstrap = (deps.bootstrapAdminEmails ?? "").split(",").map(normaliseEmail);
	if (bootstrap.includes(address)) await bootstrapAdmins(db, deps.bootstrapAdminEmails, now);

	const staff = await findActiveStaff(db, address);
	if (staff === null) return "not-staff";

	const token = randomToken();
	const dayStart = utcDayStart(now);
	const stored = await db
		.prepare(
			`INSERT INTO login_tokens (token_hash, staff_id, created_at, expires_at)
			 SELECT ?1, ?2, ?3, ?4
			  WHERE (SELECT COUNT(*) FROM login_tokens WHERE staff_id = ?2 AND created_at > ?5) < ?6
			    AND (SELECT COUNT(*) FROM login_tokens WHERE staff_id = ?2 AND created_at >= ?7) < ?8
			    AND (SELECT COUNT(*) FROM login_tokens WHERE created_at >= ?7) < ?9`,
		)
		.bind(
			await sha256(token),
			staff.id,
			now,
			now + LINK_LIFETIME_MS,
			now - LINK_LIFETIME_MS,
			LINKS_PER_ADDRESS_PER_15_MIN,
			dayStart,
			LINKS_PER_ADDRESS_PER_DAY,
			LINKS_PER_DAY,
		)
		.run();
	if (stored.meta.changes !== 1) return "rate-limited";

	const link = `${deps.siteUrl.replace(/\/+$/, "")}/signin/verify?t=${token}`;
	return sendEmail({ db, sender: deps.sender }, signInEmail(staff, link), {
		template: "signin_link",
		staffId: staff.id,
		now,
	});
}

function signInEmail(staff: StaffMember, link: string) {
	const name = escapeHtml(staff.name);
	return {
		to: staff.email,
		subject: "Your sign-in link for Fit Africa Fest",
		text: `Hi ${staff.name},\n\nUse this link to sign in to the Fit Africa Fest staff pages:\n${link}\n\nIt works once and expires in 15 minutes. If you did not ask for it, ignore this email.\n`,
		html: `<p>Hi ${name},</p>
<p><a href="${link}">Sign in to the Fit Africa Fest staff pages</a></p>
<p>Or paste this link into your browser:<br>${link}</p>
<p>It works once and expires in 15 minutes. If you did not ask for it, ignore this email.</p>`,
	};
}

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type SignInResult =
	| { ok: true; session: string; expiresAt: number; staff: StaffMember }
	| { ok: false; reason: "invalid" | "closed" };

/**
 * Uses a sign-in link: marks the token used in the same statement that checks
 * it is unused and unexpired, so it can never work twice, then opens a session.
 * `reason: "closed"` means a Door sign-in after Door sessions have ended.
 */
export async function useSignInLink(db: D1Database, token: string, now: number): Promise<SignInResult> {
	if (!token) return { ok: false, reason: "invalid" };

	const used = await db
		.prepare(
			`UPDATE login_tokens SET used_at = ?1
			  WHERE token_hash = ?2 AND used_at IS NULL AND expires_at > ?1
			 RETURNING staff_id`,
		)
		.bind(now, await sha256(token))
		.first<{ staff_id: number }>();
	if (used === null) return { ok: false, reason: "invalid" };

	const staff = await db
		.prepare(`SELECT id, email, name, role FROM staff WHERE id = ?1 AND active = 1`)
		.bind(used.staff_id)
		.first<StaffMember>();
	if (staff === null) return { ok: false, reason: "invalid" };

	const expiresAt = sessionEnd(staff.role, now);
	if (expiresAt <= now) return { ok: false, reason: "closed" };

	const session = randomToken();
	await db
		.prepare(`INSERT INTO sessions (token_hash, staff_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`)
		.bind(await sha256(session), staff.id, now, expiresAt)
		.run();
	return { ok: true, session, expiresAt, staff };
}
