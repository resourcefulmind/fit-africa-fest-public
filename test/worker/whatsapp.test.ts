import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { changeContact, renamePlusOne, swapPlusOne } from "../../src/lib/admin/changes";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { drainWhatsappOutbox, HELD, HOLD_MS, ticketWhatsappStatus } from "../../src/lib/outbox/whatsapp";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { GRAPH_VERSION, type WhatsappConfig } from "../../src/lib/whatsapp/cloud-api";
import { helpReply, saveHelpContact } from "../../src/lib/whatsapp/help";
import { handleWhatsappEvents, verifySubscription } from "../../src/lib/whatsapp/webhook";
import { runMinuteJobs } from "../../src/server/cron";

// This file owns its D1 (storage is isolated per test file).
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const SECRET = "test-app-secret";
let admin: StaffMember;
let rep: StaffMember;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM whatsapp_replies"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("UPDATE site_settings SET whatsapp_help_name = NULL, whatsapp_help_phone = NULL WHERE id = 1"),
		env.DB.prepare("UPDATE settings SET capacity = 200, change_deadline_at = 1795906800000 WHERE id = 1"),
	]);
	if (admin === undefined) {
		await addStaff(env.DB, { email: "wa-admin@example.test", name: "WA Admin", role: "admin" }, NOW);
		await addStaff(env.DB, { email: "wa-rep@example.test", name: "WA Rep", role: "rep" }, NOW);
		admin = (await findActiveStaff(env.DB, "wa-admin@example.test"))!;
		rep = (await findActiveStaff(env.DB, "wa-rep@example.test"))!;
	}
});

async function sold(overrides: Partial<SaleInput> = {}) {
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name: "Chiamaka  Obi",
			phone: "0803 000 0101",
			email: "",
			payment: "cash",
			note: "",
			mailingList: false,
			plusOne: { name: "Tunde Bello", phone: "0803 000 0102", email: "" },
			...overrides,
		},
		NOW,
	);
	if (!result.ok) throw new Error(`sale refused: ${result.reason}`);
	return result;
}

/** A fake Graph API: records each request and answers from `reply`. */
function meta(reply: (body: Record<string, unknown>, n: number) => { status?: number; json: unknown } = (_, n) => ({ json: { messages: [{ id: `wamid.${n}` }] } })) {
	const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
	const config: WhatsappConfig = {
		token: "test-token",
		phoneNumberId: "1234567890",
		fetch: async (input, init) => {
			const body = JSON.parse(String(init?.body));
			calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body });
			const answer = reply(body, calls.length);
			return new Response(JSON.stringify(answer.json), { status: answer.status ?? 200, headers: { "Content-Type": "application/json" } });
		},
	};
	return { calls, config };
}

const error = (code: number, details = "detail") => ({ status: 400, json: { error: { code, message: "x", error_data: { details } } } });

const rows = () =>
	env.DB.prepare(`SELECT o.status, o.attempts, o.send_after AS sendAfter, o.last_error AS lastError, t.kind FROM outbox o JOIN tickets t ON t.id = o.ticket_id WHERE o.channel = 'whatsapp' ORDER BY o.id`).all<{
		status: string;
		attempts: number;
		sendAfter: number;
		lastError: string | null;
		kind: string;
	}>().then((r) => r.results);

describe("queueing Ticket messages", () => {
	it("queues one message per Ticket with a phone when a sale is recorded", async () => {
		await sold();
		expect((await rows()).map((r) => [r.kind, r.status])).toEqual([
			["guest", "pending"],
			["plus_one", "pending"],
		]);
	});

	it("gives a swapped Plus-One a fresh message and cancels the one waiting for the first", async () => {
		const sale = await sold();
		const swapped = await swapPlusOne(env.DB, sale.registrationId, { name: "New Plus", phone: "0803 000 0103", email: "" }, admin, NOW);
		if (!swapped.ok) throw new Error("swap refused");

		const plusOnes = (await rows()).filter((r) => r.kind === "plus_one");
		expect(plusOnes.map((r) => r.status)).toEqual(["failed", "pending"]);
		expect(plusOnes[0].lastError).toBe("The Ticket now names someone else");
	});

	it("sends again to a new number, and not for a corrected name", async () => {
		const sale = await sold();
		await renamePlusOne(env.DB, sale.registrationId, "Tunde Bello-Ade", admin, NOW);
		expect(await rows()).toHaveLength(2);

		await changeContact(env.DB, sale.registrationId, "plus_one", { phone: "0803 000 0109", email: "" }, admin, NOW);
		const plusOnes = (await rows()).filter((r) => r.kind === "plus_one");
		expect(plusOnes.map((r) => [r.status, r.lastError])).toEqual([
			["failed", "The Ticket now has a different phone number"],
			["pending", null],
		]);

		// The same number again changes nothing.
		await changeContact(env.DB, sale.registrationId, "plus_one", { phone: "0803 000 0109", email: "" }, admin, NOW);
		expect((await rows()).filter((r) => r.kind === "plus_one")).toHaveLength(2);
	});
});

describe("sending through Meta", () => {
	it("sends the Guest's and the Plus-One's templates with named parameters and the Ticket code in the button", async () => {
		const sale = await sold();
		const { calls, config } = meta();

		expect(await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW)).toEqual({ sent: 2, held: 0, retrying: 0, failed: 0 });

		expect(calls[0].url).toBe(`https://graph.facebook.com/${GRAPH_VERSION}/1234567890/messages`);
		expect(calls[0].auth).toBe("Bearer test-token");
		expect(calls[0].body).toEqual({
			messaging_product: "whatsapp",
			recipient_type: "individual",
			to: "2348030000101",
			type: "template",
			template: {
				name: "ticket_ready",
				language: { code: "en" },
				components: [
					{ type: "body", parameters: [{ type: "text", parameter_name: "first_name", text: "Chiamaka" }] },
					{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", parameter_name: "ticket_code", text: sale.ticketCode }] },
				],
			},
		});
		const plusOne = calls[1].body.template as { name: string; components: { parameters: unknown[] }[] };
		expect(plusOne.name).toBe("plus_one_ticket_ready");
		expect(plusOne.components[0].parameters).toEqual([
			{ type: "text", parameter_name: "first_name", text: "Tunde" },
			{ type: "text", parameter_name: "guest_name", text: "Chiamaka Obi" },
		]);
		expect(await ticketWhatsappStatus(env.DB, sale.ticketCode)).toEqual({ state: "sent" });
	});

	it("holds every waiting message an hour, without counting an attempt, until Meta approves the template", async () => {
		const sale = await sold();
		const { calls, config } = meta(() => error(132001, "Template name does not exist in the translation"));

		expect(await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW)).toMatchObject({ sent: 0, held: 2 });

		expect(calls).toHaveLength(1);
		for (const row of await rows()) {
			expect(row).toMatchObject({ status: "pending", attempts: 0, sendAfter: NOW + HOLD_MS });
			expect(row.lastError?.startsWith(HELD)).toBe(true);
		}
		expect(await ticketWhatsappStatus(env.DB, sale.ticketCode)).toEqual({ state: "waiting", held: true });

		// Nothing is due until the hour is up; then the backlog goes.
		const approved = meta();
		expect(await drainWhatsappOutbox({ db: env.DB, whatsapp: approved.config }, NOW + HOLD_MS - 1)).toMatchObject({ sent: 0 });
		expect(await drainWhatsappOutbox({ db: env.DB, whatsapp: approved.config }, NOW + HOLD_MS)).toMatchObject({ sent: 2 });
	});

	it("retries a throttled message later, and gives up on a number that is not on WhatsApp", async () => {
		const sale = await sold();
		const { config } = meta((body) => (body.to === "2348030000101" ? error(130429) : error(131026, "Message undeliverable")));

		expect(await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW)).toMatchObject({ retrying: 1, failed: 1 });

		const [guest, plusOne] = await rows();
		expect(guest).toMatchObject({ status: "pending", attempts: 1, sendAfter: NOW + 60_000 });
		expect(plusOne).toMatchObject({ status: "failed", lastError: "131026 Message undeliverable" });
		expect(await ticketWhatsappStatus(env.DB, sale.plusOneTicketCode!)).toMatchObject({ state: "failed" });
	});

	it("sends no more than the 24-hour limit", async () => {
		await sold();
		await sold({ phone: "0803 000 0111", plusOne: null });
		const { calls, config } = meta();

		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW, { limit: 2 });
		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW + 60_000, { limit: 2 });

		expect(calls).toHaveLength(2);
		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW + 24 * 60 * 60_000 + 1, { limit: 2 });
		expect(calls).toHaveLength(3);
	});

	it("never sends for a cancelled Registration", async () => {
		const sale = await sold();
		await cancelRegistration(env.DB, sale.registrationId, { note: "Asked by phone", confirmed: true }, admin, NOW);
		const { calls, config } = meta();

		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW);

		expect(calls).toHaveLength(0);
		expect((await rows()).map((r) => r.status)).toEqual(["failed", "failed"]);
	});

	it("waits in the outbox while Meta's keys are unset, and the minute job sends once they exist", async () => {
		await sold();
		await runMinuteJobs({ DB: env.DB, SITE_URL: "", RESEND_API_KEY: undefined }, NOW, { log: () => {} });
		expect((await rows()).map((r) => r.status)).toEqual(["pending", "pending"]);

		const { calls, config } = meta();
		await runMinuteJobs({ DB: env.DB, SITE_URL: "", RESEND_API_KEY: undefined }, NOW, { log: () => {}, whatsapp: config });
		expect(calls).toHaveLength(2);
	});
});

/** A webhook POST signed as Meta signs it. */
async function signed(payload: unknown, secret = SECRET): Promise<Request> {
	const body = JSON.stringify(payload);
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
	const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
	return new Request("https://fitafricafest.com/api/whatsapp/webhook", { method: "POST", body, headers: { "X-Hub-Signature-256": `sha256=${hex}` } });
}

const event = (value: unknown) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] });

describe("the webhook", () => {
	it("answers Meta's handshake only with our verify token", () => {
		const url = (token: string) => new URL(`https://x.test/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42`);
		expect(verifySubscription(url("ours"), "ours").status).toBe(200);
		expect(verifySubscription(url("theirs"), "ours").status).toBe(403);
		expect(verifySubscription(url("ours"), undefined).status).toBe(503);
	});

	it("refuses an event without our signature", async () => {
		const forged = await signed(event({}), "someone-else");
		expect((await handleWhatsappEvents(forged, { db: env.DB, appSecret: SECRET, whatsapp: null, now: NOW })).status).toBe(401);
	});

	it("records delivery receipts, never moving back, and the reason a message failed", async () => {
		const sale = await sold();
		const { config } = meta();
		await drainWhatsappOutbox({ db: env.DB, whatsapp: config }, NOW);
		const deps = { db: env.DB, appSecret: SECRET, whatsapp: null, now: NOW };

		await handleWhatsappEvents(await signed(event({ statuses: [{ id: "wamid.1", status: "read", timestamp: "1793710000" }] })), deps);
		await handleWhatsappEvents(await signed(event({ statuses: [{ id: "wamid.1", status: "delivered", timestamp: "1793709000" }] })), deps);
		expect(await ticketWhatsappStatus(env.DB, sale.ticketCode)).toEqual({ state: "read" });

		const failure = { id: "wamid.2", status: "failed", timestamp: "1793710000", errors: [{ code: 131026, error_data: { details: "Message undeliverable" } }] };
		await handleWhatsappEvents(await signed(event({ statuses: [failure] })), deps);
		expect(await ticketWhatsappStatus(env.DB, sale.plusOneTicketCode!)).toEqual({ state: "failed", reason: "131026 Message undeliverable" });
	});

	it("replies once per number, naming the help contact from Admin settings", async () => {
		await saveHelpContact(env.DB, { name: "Opeyemi", phone: "0803 000 0199" }, admin.id, NOW);
		const { calls, config } = meta();
		const deps = { db: env.DB, appSecret: SECRET, whatsapp: config, now: NOW };
		const message = event({ messages: [{ from: "2348030000150", id: "wamid.in1", type: "text", text: { body: "Hello?" } }] });

		expect((await handleWhatsappEvents(await signed(message), deps)).status).toBe(200);
		await handleWhatsappEvents(await signed(message), deps);

		expect(calls).toHaveLength(1);
		expect(calls[0].body).toMatchObject({ to: "2348030000150", type: "text" });
		expect((calls[0].body.text as { body: string }).body).toBe(
			"Thanks for your message. This number only sends Fit Africa Fest tickets, so nobody reads replies here. For help, message Opeyemi on WhatsApp: wa.me/2348030000199 or email hello@fitafricafest.com.",
		);
	});

	it("tries the reply again on the next message when Meta refused it", async () => {
		const { calls, config } = meta((_, n) => (n === 1 ? error(131000) : { json: { messages: [{ id: "wamid.r" }] } }));
		const deps = { db: env.DB, appSecret: SECRET, whatsapp: config, now: NOW };
		const message = event({ messages: [{ from: "2348030000151", id: "wamid.in2", type: "text" }] });

		await handleWhatsappEvents(await signed(message), deps);
		await handleWhatsappEvents(await signed(message), { ...deps, now: NOW + 1 });

		expect(calls).toHaveLength(2);
	});
});

describe("the help contact", () => {
	it("points to email until a number is set, and checks what an Admin types", async () => {
		expect(helpReply({ name: null, phone: null })).toBe(
			"Thanks for your message. This number only sends Fit Africa Fest tickets, so nobody reads replies here. For help, email hello@fitafricafest.com.",
		);
		expect(await saveHelpContact(env.DB, { name: "Opeyemi", phone: "12" }, admin.id, NOW)).toEqual({ ok: false, reason: "invalid", fields: ["phone"] });
		expect(await saveHelpContact(env.DB, { name: "", phone: "0803 000 0199" }, admin.id, NOW)).toEqual({ ok: false, reason: "invalid", fields: ["name"] });
		expect(await saveHelpContact(env.DB, { name: "Opeyemi", phone: "0803 000 0199" }, admin.id, NOW)).toEqual({ ok: true, changed: true });
		expect(await saveHelpContact(env.DB, { name: "Opeyemi", phone: "+234 803 000 0199" }, admin.id, NOW)).toEqual({ ok: true, changed: false });
	});
});
