import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { sendEmail } from "../../src/lib/email/quota";
import type { EmailMessage, EmailSender } from "../../src/lib/email/sender";
import { drainEmailOutbox, SWEAT_PASS_EMAIL_RESERVE, UPGRADED_SWEAT_PASS } from "../../src/lib/outbox/email";
import { drainWhatsappOutbox } from "../../src/lib/outbox/whatsapp";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass, type SweatPassInput } from "../../src/lib/sweat/passes";
import type { WhatsappConfig } from "../../src/lib/whatsapp/cloud-api";

const ORIGIN = "https://fitafricafest.com";
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let n = 0;

function fakeSender() {
	const sent: EmailMessage[] = [];
	const sender: EmailSender = {
		async send(message) {
			sent.push(message);
			return { ok: true, id: `re_${sent.length}` };
		},
	};
	return { sent, sender };
}

function meta() {
	const calls: Record<string, unknown>[] = [];
	const config: WhatsappConfig = {
		token: "test-token",
		phoneNumberId: "1234567890",
		fetch: async (_input, init) => {
			calls.push(JSON.parse(String(init?.body)));
			return new Response(JSON.stringify({ messages: [{ id: `wamid.${calls.length}` }] }), { headers: { "Content-Type": "application/json" } });
		},
	};
	return { calls, config };
}

const pass = async (overrides: Partial<SweatPassInput> = {}, at = NOW) => {
	const result = await createSweatPass(
		env.DB,
		{ name: "Bisi Sweat", phone: `0803 200 ${String(++n).padStart(4, "0")}`, email: `sweat-${n}@example.test`, forMinor: false, mailingList: false, ...overrides },
		at,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result.code;
};

async function paidSale(email: string, at = NOW) {
	const staffEmail = `sweat-rep-${++n}@example.test`;
	await addStaff(env.DB, { email: staffEmail, name: "Sweat Rep", role: "rep" }, at);
	const rep = (await findActiveStaff(env.DB, staffEmail))!;
	const sale = await recordAssistedSale(
		env.DB,
		{ saleId: crypto.randomUUID(), repId: rep.id, name: "Paid Guest", phone: `0803 300 ${String(++n).padStart(4, "0")}`, email, payment: "cash", note: "", mailingList: false },
		at,
	);
	if (!sale.ok) throw new Error("setup: sale");
}

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM outbox"), env.DB.prepare("DELETE FROM sweat_passes")]);
});

describe("Sweat Pass messages", () => {
	it("email after every waiting paid Ticket, even an older pass, with the QR code and the invitation to The Rave", async () => {
		const code = await pass({ name: "Bisi Sweat" }, NOW - 60_000);
		await paidSale("paid-first@example.test");
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 5 });

		expect(sent.map((m) => m.to)).toEqual(["paid-first@example.test", `sweat-${n - 2}@example.test`]);
		const email = sent[1];
		expect(email.subject).toBe("You're in: your Fit Africa Fest Free Workout Pass");
		expect(email.text).toContain(`Open the Free Workout Pass: ${ORIGIN}/t/${code}`);
		expect(email.text).toContain("Accreditation opens at 6am, we move at 7am, and we're done by 11am, at Welcome Centre Hotels, Ikeja, Lagos.");
		expect(email.text).toContain(`I'm in for the rave: ${ORIGIN}/register?pass=${code}`);
		expect(email.attachments?.[0]).toMatchObject({ filename: "sweat-pass-qr.png", content_id: "ticket-qr" });
	});

	it("speaks to the parent or guardian of a child, and offers no Rave", async () => {
		await pass({ name: "Tolu Sweat", forMinor: true });
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000);

		expect(sent[0].subject).toBe("Tolu's Fit Africa Fest Free Workout Pass");
		expect(sent[0].text).toMatch(/^Hello,\n\nHere is Tolu Sweat's Free Workout Pass/);
		expect(sent[0].text).not.toContain("rave");
	});

	it(`never takes the last ${SWEAT_PASS_EMAIL_RESERVE} emails of the day, which stay for paid Tickets`, async () => {
		const links = fakeSender();
		for (let i = 0; i < 100 - SWEAT_PASS_EMAIL_RESERVE; i++) {
			await sendEmail({ db: env.DB, sender: links.sender }, { to: `staff${i}@example.test`, subject: "Sign in", html: "", text: "" }, { template: "signin_link", now: NOW + i });
		}
		await pass();
		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };

		expect(await drainEmailOutbox(deps, NOW + 60_000)).toMatchObject({ sent: 0, deferred: 1 });
		await paidSale("paid@example.test", NOW + 61_000);
		expect(await drainEmailOutbox(deps, NOW + 120_000)).toMatchObject({ sent: 1 });
		expect(sent.map((m) => m.to)).toEqual(["paid@example.test"]);
	});

	it("go on WhatsApp after paid Tickets, as sweat_pass_ready with the pass's code in the button", async () => {
		const code = await pass({ name: "Bisi Sweat", phone: "0803 200 9999" }, NOW - 60_000);
		await paidSale("");
		const { calls, config } = meta();

		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW + 60_000);

		expect(calls.map((c) => (c.template as { name: string }).name)).toEqual(["ticket_ready", "sweat_pass_ready"]);
		expect(calls[1]).toMatchObject({
			to: "2348032009999",
			template: {
				components: [
					{ type: "body", parameters: [{ parameter_name: "first_name", text: "Bisi" }] },
					{ type: "button", parameters: [{ parameter_name: "ticket_code", text: code }] },
				],
			},
		});
	});

	it("are dropped, not sent, once the pass is upgraded", async () => {
		const code = await pass();
		await env.DB.prepare("UPDATE sweat_passes SET status = 'upgraded' WHERE code = ?1").bind(code).run();
		const { sent, sender } = fakeSender();
		const { calls, config } = meta();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000);
		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW + 60_000);

		expect(sent).toHaveLength(0);
		expect(calls).toHaveLength(0);
		expect((await env.DB.prepare("SELECT DISTINCT status, last_error FROM outbox").all()).results).toEqual([
			{ status: "failed", last_error: UPGRADED_SWEAT_PASS },
		]);
	});
});
