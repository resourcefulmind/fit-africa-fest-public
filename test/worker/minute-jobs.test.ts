import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { deleteExpiredSignIns } from "../../src/lib/auth/cleanup";
import { requestSignInLink, useSignInLink } from "../../src/lib/auth/signin";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import type { EmailMessage, EmailSender } from "../../src/lib/email/sender";
import { createHold, HOLD_MS } from "../../src/lib/online/hold";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { createSweatPass, sweatPassByCode } from "../../src/lib/sweat/passes";
import { runMinuteJobs } from "../../src/server/cron";

const SITE = "https://fitafricafest.com";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let n = 0;

function inbox() {
	const sent: EmailMessage[] = [];
	const sender: EmailSender = {
		async send(message) {
			sent.push(message);
			return { ok: true, id: "re_1" };
		},
	};
	return { sent, sender };
}

async function staffMember(now: number) {
	const email = `cron-staff-${++n}@example.test`;
	await addStaff(env.DB, { email, name: "Cron Staff", role: "rep" }, now);
	return email;
}

describe("the minute cron job", () => {
	it("emails a newly issued Ticket, logging it instead while RESEND_API_KEY is unset", async () => {
		const now = Date.parse("2026-11-10T12:00:00+01:00");
		const rep = (await findActiveStaff(env.DB, await staffMember(now)))!;
		const sale = await recordAssistedSale(
			env.DB,
			{
				saleId: crypto.randomUUID(),
				repId: rep.id,
				name: "Bisi Test",
				phone: "0803 000 0002",
				email: "bisi@example.test",
				payment: "cash",
				note: "",
				mailingList: false,
			},
			now,
		);
		if (!sale.ok) throw new Error("sale refused");
		const lines: string[] = [];

		await runMinuteJobs({ ...env, RESEND_API_KEY: "", SITE_URL: SITE }, now + MINUTE, { log: (line) => lines.push(line) });

		const logged = lines.join("\n");
		expect(logged).toContain("[email not sent: RESEND_API_KEY is unset] to=bisi@example.test");
		expect(logged).toContain(`${SITE}/t/${sale.ticketCode}`);
	});

	it("leaves Ticket emails waiting when there is no SITE_URL to link to", async () => {
		const lines: string[] = [];
		const { sent, sender } = inbox();

		await runMinuteJobs({ ...env, SITE_URL: "" }, Date.parse("2026-11-11T12:00:00+01:00"), {
			sender,
			log: (line) => lines.push(line),
		});

		expect(sent).toHaveLength(0);
		expect(lines.join("\n")).toContain("SITE_URL");
	});
});

describe("deleting expired sign-ins", () => {
	it("keeps the day's used and expired sign-in links, so the daily sign-in limit still holds", async () => {
		const start = Date.parse("2026-10-25T09:00:00+01:00");
		const email = await staffMember(start);
		const deps = { db: env.DB, sender: inbox().sender, siteUrl: SITE };
		for (const at of [0, 1, 2, 20, 21, 22].map((m) => start + m * MINUTE)) {
			expect(await requestSignInLink(deps, email, at)).toBe("sent");
		}

		await deleteExpiredSignIns(env.DB, start + 60 * MINUTE);

		expect(await requestSignInLink(deps, email, start + 61 * MINUTE)).toBe("rate-limited");
	});

	it("deletes expired sessions and the sign-in links of earlier UTC days, once", async () => {
		const day = Date.parse("2026-10-01T09:00:00+01:00");
		const email = await staffMember(day);
		const mail = inbox();
		await requestSignInLink({ db: env.DB, sender: mail.sender, siteUrl: SITE }, email, day);
		const token = new URL(mail.sent[0].text.match(/https:\/\/\S+/)![0]).searchParams.get("t")!;
		expect((await useSignInLink(env.DB, token, day)).ok).toBe(true);

		const later = day + 8 * DAY; // past the 7-day Rep session
		const first = await deleteExpiredSignIns(env.DB, later);
		expect(first.sessions).toBeGreaterThanOrEqual(1);
		expect(first.links).toBeGreaterThanOrEqual(1);
		expect(await deleteExpiredSignIns(env.DB, later)).toEqual({ sessions: 0, links: 0 });
	});
});

describe("expiring Holds", () => {
	it("marks an unpaid online Hold expired once its 30 minutes are up", async () => {
		const now = Date.parse("2026-11-12T10:00:00+01:00");
		const hold = await createHold(
			env.DB,
			{ name: "Cron Hold", phone: "0803 000 0800", email: "cron-hold@example.test", mailingList: false, plusOne: null },
			now,
		);
		if (!hold.ok) throw new Error("hold refused");

		await runMinuteJobs({ DB: env.DB, SITE_URL: "", RESEND_API_KEY: undefined }, now + HOLD_MS, { log: () => {} });

		expect(await env.DB.prepare("SELECT status FROM registrations WHERE id = ?1").bind(hold.registrationId).first("status")).toBe(
			"expired",
		);
	});
});

describe("keeping everyone's details after the festival", () => {
	it("still holds a Guest and a Free Workout Pass holder who are not on the Mailing List, on and after 31 January 2027", async () => {
		const sold = Date.parse("2026-11-20T12:00:00+01:00");
		const rep = (await findActiveStaff(env.DB, await staffMember(sold)))!;
		const sale = await recordAssistedSale(
			env.DB,
			{
				saleId: crypto.randomUUID(),
				repId: rep.id,
				name: "Kept Guest",
				phone: "0803 000 0931",
				email: "kept-guest@example.test",
				payment: "transfer",
				note: "",
				mailingList: false,
			},
			sold,
		);
		if (!sale.ok) throw new Error("sale refused");
		const pass = await createSweatPass(
			env.DB,
			{ name: "Kept Pass", phone: "0803 000 0932", email: "kept-pass@example.test", forMinor: false, mailingList: false },
			sold,
		);
		if (!pass.ok) throw new Error("pass refused");

		const lagosMidnight31Jan2027 = Date.parse("2027-01-30T23:00:00Z");
		for (const at of [lagosMidnight31Jan2027, lagosMidnight31Jan2027 + DAY]) {
			await runMinuteJobs({ ...env, SITE_URL: "" }, at, { log: () => {} });
		}

		expect((await ticketByCode(env.DB, sale.ticketCode))?.name).toBe("Kept Guest");
		expect((await sweatPassByCode(env.DB, pass.code))?.name).toBe("Kept Pass");
	});
});
