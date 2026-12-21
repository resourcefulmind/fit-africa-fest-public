import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { endSession, staffForSession } from "../../src/lib/auth/session";
import { requestSignInLink, useSignInLink } from "../../src/lib/auth/signin";
import { addStaff, changeRole, findActiveStaff, removeStaff } from "../../src/lib/auth/staff";
import type { EmailMessage, EmailSender } from "../../src/lib/email/sender";

const SITE = "https://fitafricafest.com";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let n = 0;
const unique = (prefix: string) => `${prefix}-${++n}@example.test`;

function inbox() {
	const sent: EmailMessage[] = [];
	const sender: EmailSender = {
		async send(message) {
			sent.push(message);
			return { ok: true, id: "re_1" };
		},
	};
	/** The sign-in token in the last email to `to`. */
	const tokenFor = (to: string) => {
		const text = sent.filter((m) => m.to === to).at(-1)?.text ?? "";
		const link = text.match(/https:\/\/fitafricafest\.com\/signin\/verify\?t=[\w-]+/)?.[0];
		return link ? new URL(link).searchParams.get("t") : null;
	};
	return { sent, sender, tokenFor };
}

// Each test runs on its own day so the daily sign-in limits never interfere.
let dayOffset = 0;
const freshDay = () => Date.parse("2026-10-21T10:00:00+01:00") + ++dayOffset * DAY;

async function staffMember(role: "admin" | "rep" | "door", now: number) {
	const email = unique(role);
	await addStaff(env.DB, { email, name: role, role }, now);
	return email;
}

async function signIn(email: string, now: number) {
	const mail = inbox();
	await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, email, now);
	const result = await useSignInLink(env.DB, mail.tokenFor(email) ?? "", now);
	if (!result.ok) throw new Error(`sign-in failed: ${result.reason}`);
	return result;
}

describe("requesting a sign-in link", () => {
	it("emails a link on fitafricafest.com to an address on the staff allowlist", async () => {
		const now = freshDay();
		const email = await staffMember("rep", now);
		const mail = inbox();

		expect(await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, ` ${email.toUpperCase()} `, now)).toBe(
			"sent",
		);
		expect(mail.sent).toHaveLength(1);
		expect(mail.sent[0].subject).toBe("Your sign-in link for Fit Africa Fest");
		expect(mail.tokenFor(email)).toMatch(/^[\w-]{43}$/);
		expect(mail.sent[0].html).toContain(`${SITE}/signin/verify?t=`);
	});

	it("sends nothing to an address that is not on the allowlist, or was removed", async () => {
		const now = freshDay();
		const removed = await staffMember("rep", now);
		await removeStaff(env.DB, (await findActiveStaff(env.DB, removed))!.id);
		const mail = inbox();

		expect(await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, unique("stranger"), now)).toBe(
			"not-staff",
		);
		expect(await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, removed, now)).toBe("not-staff");
		expect(mail.sent).toHaveLength(0);
	});

	it("lets a bootstrap Admin sign in before anyone has added them", async () => {
		const now = freshDay();
		const email = unique("first-admin");
		const mail = inbox();

		await requestSignInLink(
			{ db: env.DB, sender: mail.sender, siteUrl: SITE, bootstrapAdminEmails: `other@example.test,${email}` },
			email,
			now,
		);
		const result = await useSignInLink(env.DB, mail.tokenFor(email) ?? "", now);

		expect(result).toMatchObject({ ok: true, staff: { email, role: "admin" } });
	});

	it("sends at most 3 links to one address in 15 minutes", async () => {
		const now = freshDay();
		const email = await staffMember("door", now);
		const mail = inbox();
		const deps = { db: env.DB, sender: mail.sender, siteUrl: SITE };

		for (let i = 0; i < 3; i++) expect(await requestSignInLink(deps, email, now + i * MINUTE)).toBe("sent");
		expect(await requestSignInLink(deps, email, now + 3 * MINUTE)).toBe("rate-limited");
		expect(mail.sent).toHaveLength(3);
		expect(await requestSignInLink(deps, email, now + 15 * MINUTE + 1)).toBe("sent");
	});

	it("caps sign-in links per UTC day so Ticket emails keep most of the Resend quota", async () => {
		const now = freshDay();
		const mail = inbox();
		const deps = { db: env.DB, sender: mail.sender, siteUrl: SITE };
		const outcomes: string[] = [];
		for (let i = 0; i < 11; i++) {
			const email = await staffMember("rep", now);
			for (let j = 0; j < 3; j++) outcomes.push(await requestSignInLink(deps, email, now + j * MINUTE));
		}

		expect(outcomes.filter((o) => o === "sent")).toHaveLength(30);
		expect(outcomes.at(-1)).toBe("rate-limited");
	});
});

describe("using a sign-in link", () => {
	it("works once", async () => {
		const now = freshDay();
		const email = await staffMember("admin", now);
		const mail = inbox();
		await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, email, now);
		const token = mail.tokenFor(email)!;

		const first = await useSignInLink(env.DB, token, now + MINUTE);
		const second = await useSignInLink(env.DB, token, now + 2 * MINUTE);

		expect(first).toMatchObject({ ok: true, staff: { email, role: "admin" } });
		expect(second).toEqual({ ok: false, reason: "invalid" });
	});

	it("works once even when opened twice at the same moment", async () => {
		const now = freshDay();
		const email = await staffMember("rep", now);
		const mail = inbox();
		await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, email, now);
		const token = mail.tokenFor(email)!;

		const results = await Promise.all(Array.from({ length: 5 }, () => useSignInLink(env.DB, token, now + MINUTE)));

		expect(results.filter((r) => r.ok)).toHaveLength(1);
	});

	it("expires 15 minutes after it was sent", async () => {
		const now = freshDay();
		const email = await staffMember("rep", now);
		const mail = inbox();
		const deps = { db: env.DB, sender: mail.sender, siteUrl: SITE };
		await requestSignInLink(deps, email, now);
		const stale = mail.tokenFor(email)!;
		await requestSignInLink(deps, email, now + MINUTE);
		const fresh = mail.tokenFor(email)!;

		expect(await useSignInLink(env.DB, stale, now + 15 * MINUTE)).toEqual({ ok: false, reason: "invalid" });
		expect(await useSignInLink(env.DB, fresh, now + 15 * MINUTE)).toMatchObject({ ok: true });
	});

	it("refuses a made-up or empty token", async () => {
		expect(await useSignInLink(env.DB, "", freshDay())).toEqual({ ok: false, reason: "invalid" });
		expect(await useSignInLink(env.DB, "x".repeat(43), freshDay())).toEqual({ ok: false, reason: "invalid" });
	});

	it("refuses a link for someone removed after it was sent", async () => {
		const now = freshDay();
		const email = await staffMember("rep", now);
		const mail = inbox();
		await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, email, now);
		await removeStaff(env.DB, (await findActiveStaff(env.DB, email))!.id);

		expect(await useSignInLink(env.DB, mail.tokenFor(email)!, now + MINUTE)).toEqual({ ok: false, reason: "invalid" });
	});
});

describe("sessions", () => {
	it("keep an Admin or Rep signed in for 7 days", async () => {
		const now = freshDay();
		const email = await staffMember("rep", now);
		const { session, expiresAt } = await signIn(email, now);

		expect(expiresAt).toBe(now + 7 * DAY);
		expect(await staffForSession(env.DB, session, now + 7 * DAY - 1)).toMatchObject({ email, role: "rep" });
		expect(await staffForSession(env.DB, session, now + 7 * DAY)).toBeNull();
	});

	it("end Door Staff sessions at 04:00 WAT on 6 December 2026, when the after party ends", async () => {
		const morning = Date.parse("2026-12-05T08:00:00+01:00");
		const email = await staffMember("door", morning);
		const { session, expiresAt } = await signIn(email, morning);

		expect(expiresAt).toBe(Date.parse("2026-12-06T03:00:00Z"));
		expect(await staffForSession(env.DB, session, Date.parse("2026-12-06T03:59:59+01:00"))).toMatchObject({ role: "door" });
		expect(await staffForSession(env.DB, session, Date.parse("2026-12-06T04:00:00+01:00"))).toBeNull();
	});

	it("refuse a Door sign-in after the event has closed", async () => {
		const late = Date.parse("2026-12-06T04:00:30+01:00");
		const email = await staffMember("door", late);
		const mail = inbox();
		await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, email, late);

		expect(await useSignInLink(env.DB, mail.tokenFor(email)!, late)).toEqual({ ok: false, reason: "closed" });
	});

	it("end at sign-out", async () => {
		const now = freshDay();
		const { session } = await signIn(await staffMember("admin", now), now);

		await endSession(env.DB, session);

		expect(await staffForSession(env.DB, session, now)).toBeNull();
	});

	it("end at once when an Admin removes the staff member or changes their role", async () => {
		const now = freshDay();
		const removed = await staffMember("rep", now);
		const moved = await staffMember("admin", now);
		const a = await signIn(removed, now);
		const b = await signIn(moved, now);

		await removeStaff(env.DB, a.staff.id);
		await changeRole(env.DB, b.staff.id, "door");

		expect(await staffForSession(env.DB, a.session, now + MINUTE)).toBeNull();
		expect(await staffForSession(env.DB, b.session, now + MINUTE)).toBeNull();
	});

	it("do not exist for an unknown or missing cookie", async () => {
		expect(await staffForSession(env.DB, undefined, freshDay())).toBeNull();
		expect(await staffForSession(env.DB, "nope", freshDay())).toBeNull();
	});
});
