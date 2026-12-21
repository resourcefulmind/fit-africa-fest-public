import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { emailsSentToday, sendEmail } from "../../src/lib/email/quota";
import { emailSenderFor, type EmailMessage, type EmailSender, type SendResult } from "../../src/lib/email/sender";

/** Records what would have gone to Resend and answers with `reply`. */
function fakeSender(reply: (message: EmailMessage) => SendResult = () => ({ ok: true, id: "re_1" })) {
	const sent: EmailMessage[] = [];
	const sender: EmailSender = {
		async send(message) {
			sent.push(message);
			return reply(message);
		},
	};
	return { sent, sender };
}

const message = (to: string) => ({ to, subject: "Hello", html: "<p>Hi</p>", text: "Hi" });

describe("sendEmail and the shared Resend quota", () => {
	// 10:00 WAT on 2 November; the UTC day runs 01:00 WAT to 01:00 WAT.
	const day = Date.parse("2026-11-02T10:00:00+01:00");

	it("sends up to 100 emails in one UTC day and refuses the 101st without calling Resend", async () => {
		const { sent, sender } = fakeSender();

		for (let i = 0; i < 100; i++) {
			const outcome = await sendEmail({ db: env.DB, sender }, message(`g${i}@example.test`), {
				template: "ticket",
				now: day + i,
			});
			expect(outcome).toBe("sent");
		}
		const refused = await sendEmail({ db: env.DB, sender }, message("late@example.test"), {
			template: "signin_link",
			now: day + 200,
		});

		expect(refused).toBe("quota");
		expect(sent).toHaveLength(100);
		expect(await emailsSentToday(env.DB, day + 200)).toBe(100);
	});

	it("starts a fresh count after midnight UTC (01:00 WAT)", async () => {
		const { sender } = fakeSender();
		const justBefore = Date.parse("2026-11-03T00:59:59+01:00"); // still 2 November UTC
		const justAfter = Date.parse("2026-11-03T01:00:00+01:00");

		expect(await sendEmail({ db: env.DB, sender }, message("a@example.test"), { template: "ticket", now: justBefore })).toBe(
			"quota",
		);
		expect(await sendEmail({ db: env.DB, sender }, message("a@example.test"), { template: "ticket", now: justAfter })).toBe(
			"sent",
		);
		expect(await emailsSentToday(env.DB, justAfter)).toBe(1);
	});

	it("gives a failed send's place in the quota back", async () => {
		const later = Date.parse("2026-11-04T12:00:00+01:00");
		const { sender } = fakeSender(() => ({ ok: false, status: 422, name: "validation_error" }));

		expect(await sendEmail({ db: env.DB, sender }, message("x@example.test"), { template: "ticket", now: later })).toBe(
			"failed",
		);
		expect(await emailsSentToday(env.DB, later)).toBe(0);
	});

	it("gives every send its own Idempotency-Key", async () => {
		const later = Date.parse("2026-11-05T12:00:00+01:00");
		const { sent, sender } = fakeSender();
		await sendEmail({ db: env.DB, sender }, message("a@example.test"), { template: "ticket", now: later });
		await sendEmail({ db: env.DB, sender }, message("a@example.test"), { template: "ticket", now: later });

		expect(sent[0].idempotencyKey).toMatch(/^outbox-\d+$/);
		expect(sent[0].idempotencyKey).not.toBe(sent[1].idempotencyKey);
	});
});

describe("emailSenderFor", () => {
	const withKey = { to: "a@example.test", subject: "S", html: "<p>H</p>", text: "T", idempotencyKey: "outbox-7" };

	it("logs the email instead of sending when no Resend key is set", async () => {
		const lines: string[] = [];
		const calls: unknown[] = [];
		const sender = emailSenderFor({}, { log: (line) => lines.push(line), fetch: async (...args) => (calls.push(args), new Response()) });

		expect(await sender.send(withKey)).toMatchObject({ ok: true });
		expect(calls).toHaveLength(0);
		expect(lines.join("\n")).toContain("a@example.test");
		expect(lines.join("\n")).toContain("T");
	});

	it("posts to Resend from fitafricafest.com with the key and the Idempotency-Key", async () => {
		let request: Request | undefined;
		const sender = emailSenderFor(
			{ RESEND_API_KEY: "re_test_key" },
			{
				fetch: async (input, init) => {
					request = new Request(input, init);
					return Response.json({ id: "email_123" });
				},
			},
		);

		expect(await sender.send(withKey)).toEqual({ ok: true, id: "email_123" });
		expect(request?.url).toBe("https://api.resend.com/emails");
		expect(request?.headers.get("authorization")).toBe("Bearer re_test_key");
		expect(request?.headers.get("idempotency-key")).toBe("outbox-7");
		const body = (await request?.json()) as { from: string; to: string[]; text: string };
		expect(body.from).toMatch(/<[^@]+@fitafricafest\.com>$/);
		expect(body.to).toEqual(["a@example.test"]);
		expect(body.text).toBe("T");
		expect(body).not.toHaveProperty("reply_to");
	});

	it("sends a reply-to address to Resend only when the email has one", async () => {
		let body: Record<string, unknown> = {};
		const sender = emailSenderFor(
			{ RESEND_API_KEY: "re_test_key" },
			{
				fetch: async (input, init) => {
					body = await new Request(input, init).json();
					return Response.json({ id: "email_124" });
				},
			},
		);

		await sender.send({ ...withKey, replyTo: "hello@fitafricafest.com" });
		expect(body.reply_to).toBe("hello@fitafricafest.com");
	});

	it("reports Resend's error name and status", async () => {
		const sender = emailSenderFor(
			{ RESEND_API_KEY: "re_test_key" },
			{
				fetch: async () =>
					Response.json({ name: "daily_quota_exceeded", message: "Quota" }, { status: 429, headers: { "retry-after": "60" } }),
			},
		);

		expect(await sender.send(withKey)).toEqual({ ok: false, status: 429, name: "daily_quota_exceeded", retryAfter: "60" });
	});
});
