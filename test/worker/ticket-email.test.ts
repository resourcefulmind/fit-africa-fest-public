import { env } from "cloudflare:workers";
import jsQR from "jsqr";
import { beforeEach, describe, expect, it } from "vitest";
import { listAudit } from "../../src/lib/audit";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { emailsSentToday, sendEmail } from "../../src/lib/email/quota";
import type { EmailMessage, EmailSender, SendResult } from "../../src/lib/email/sender";
import { changeContact } from "../../src/lib/admin/changes";
import { issueCommitteeGuests } from "../../src/lib/committee/issue";
import { drainEmailOutbox, resendTicketEmail, ticketEmailStatus } from "../../src/lib/outbox/email";
import { recordAssistedSale, type SaleInput } from "../../src/lib/sales/assisted-sale";
import { setPlusOneMailingList } from "../../src/lib/sales/plus-one";
import { ticketByCode } from "../../src/lib/sales/tickets";
import { paidSquad } from "./paid-squad-helper";
import { makePromoter } from "./promoter-helpers";

const ORIGIN = "https://fitafricafest.com";
const NOW = Date.parse("2026-11-03T14:00:00+01:00");
let n = 0;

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

async function newRep(name = "Ada Rep") {
	const email = `mail-rep-${++n}@example.test`;
	await addStaff(env.DB, { email, name, role: "rep" }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

const sale = (repId: number, overrides: Partial<SaleInput> = {}): SaleInput => ({
	saleId: crypto.randomUUID(),
	repId,
	name: "Test Guest",
	phone: "0803 000 0001",
	email: "",
	payment: "cash",
	note: "",
	mailingList: false,
	...overrides,
});

async function sold(overrides: Partial<SaleInput>, at = NOW) {
	const rep = await newRep();
	const result = await recordAssistedSale(env.DB, sale(rep.id, overrides), at);
	if (!result.ok) throw new Error(`sale refused: ${result.reason}`);
	return { rep, ...result };
}

/**
 * Reads a greyscale PNG the way an email client would (checking every chunk
 * CRC and inflating the image data), then scans it with a real QR decoder.
 */
async function scanPng(png: Uint8Array): Promise<string | null> {
	expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	const view = new DataView(png.buffer, png.byteOffset);
	let width = 0;
	let depth = 0;
	const idat: Uint8Array[] = [];
	for (let at = 8; at < png.length; ) {
		const length = view.getUint32(at);
		const type = new TextDecoder().decode(png.subarray(at + 4, at + 8));
		const body = png.subarray(at + 8, at + 8 + length);
		expect(view.getUint32(at + 8 + length), `${type} CRC`).toBe(crc32(png.subarray(at + 4, at + 8 + length)));
		if (type === "IHDR") {
			width = view.getUint32(at + 8);
			depth = body[8];
			expect(body[9], "greyscale").toBe(0);
		}
		if (type === "IDAT") idat.push(body);
		at += 12 + length;
	}
	const raw = new Uint8Array(
		await new Response(new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer(),
	);
	const rowBytes = Math.ceil((width * depth) / 8);
	expect(raw.length).toBe((rowBytes + 1) * width);
	const rgba = new Uint8ClampedArray(width * width * 4);
	for (let y = 0; y < width; y++) {
		expect(raw[y * (rowBytes + 1)], "filter type").toBe(0);
		for (let x = 0; x < width; x++) {
			const bit = (raw[y * (rowBytes + 1) + 1 + ((x * depth) >> 3)] >> (7 - ((x * depth) & 7))) & 1;
			rgba.fill(bit ? 255 : 0, (y * width + x) * 4, (y * width + x) * 4 + 3);
			rgba[(y * width + x) * 4 + 3] = 255;
		}
	}
	return jsQR(rgba, width, width)?.data ?? null;
}

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) {
		c ^= byte;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return (c ^ 0xffffffff) >>> 0;
}

// Storage is shared within a file: every test starts with an empty outbox.
beforeEach(async () => {
	await env.DB.exec("DELETE FROM outbox");
});

describe("issuing a Ticket", () => {
	it("queues an email that the next drain sends with the Ticket link as text and as a button, and an inline QR image", async () => {
		const { ticketCode } = await sold({ name: "Kemi Test", email: "Kemi@Example.test" });
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000);

		expect(sent).toHaveLength(1);
		const [email] = sent;
		const link = `https://fitafricafest.com/t/${ticketCode}`;
		expect(email.to).toBe("kemi@example.test");
		expect(email.subject).toBe("Your Fit Africa Fest ticket");
		expect(email.text).toContain("It is at Welcome Centre Hotels, Ikeja, Lagos. Bring photo ID: entry is for people aged 18 and over.");
		expect(email.html).toContain("Welcome Centre Hotels");
		// No Plus-One, so nothing about one.
		expect(email.text).not.toContain("Plus-One");
		expect(email.text).toContain(link);
		expect(email.html).toContain(`href="${link}"`);
		expect(email.html).toContain(`src="cid:ticket-qr"`);
		expect(email.html).toContain(`<img src="https://fitafricafest.com/brand/email-logo.png" width="480" height="64" alt="Fit Africa Fest"`);
		expect(email.attachments).toEqual([
			expect.objectContaining({ content_id: "ticket-qr", content_type: "image/png", filename: "ticket-qr.png" }),
		]);
		const png = Uint8Array.from(atob(email.attachments![0].content), (c) => c.charCodeAt(0));
		expect(await scanPng(png)).toBe(link);
	});

	it("emails the Plus-One their own Ticket, not the Guest's", async () => {
		const { ticketCode, plusOneTicketCode } = await sold({
			name: "Kemi Test",
			email: "kemi@example.test",
			plusOne: { name: "Tayo Test", phone: "0803 000 0003", email: "tayo@example.test" },
		});
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 10 });

		const byAddress = Object.fromEntries(sent.map((m) => [m.to, m]));
		expect(Object.keys(byAddress).sort()).toEqual(["kemi@example.test", "tayo@example.test"]);
		expect(byAddress["kemi@example.test"].text).toContain(`/t/${ticketCode}`);
		expect(byAddress["tayo@example.test"].text).toContain(`/t/${plusOneTicketCode}`);
		expect(byAddress["tayo@example.test"].text).toMatch(/^Hi Tayo,/);
		expect(byAddress["tayo@example.test"].text).toContain(
			"Here is your ticket for Fit Africa Fest on Saturday 5 December 2026. You are coming as Kemi Test's Plus-One.",
		);
		// The Guest is told how their Plus-One's Ticket reaches them: from the Rep who sold it.
		expect(byAddress["kemi@example.test"].text).toContain(
			"Your Plus-One has their own ticket. The Rep who sold you yours can send it to them on WhatsApp.",
		);
		expect(byAddress["tayo@example.test"].text).not.toContain("Your Plus-One has their own ticket");
	});

	it("tells the Guest, and not their Plus-One, what they paid with a Promoter Code, in the email and on the Ticket page", async () => {
		await makePromoter(NOW, { code: "MAILCODE", percent: 10 });
		const { ticketCode, plusOneTicketCode } = await sold({
			name: "Kemi Code",
			email: "kemi.code@example.test",
			phone: "0803 000 0051",
			plusOne: { name: "Tayo Code", phone: "0803 000 0052", email: "tayo.code@example.test" },
			code: "MAILCODE",
		});
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 10 });

		const byAddress = Object.fromEntries(sent.map((m) => [m.to, m]));
		// ₦60,000 less 10%.
		expect(byAddress["kemi.code@example.test"].text).toContain("Paid ₦54,000 with code MAILCODE.");
		expect(byAddress["kemi.code@example.test"].html).toContain("Paid ₦54,000 with code MAILCODE.");
		expect(byAddress["tayo.code@example.test"].text).not.toContain("₦");
		expect(await ticketByCode(env.DB, ticketCode)).toMatchObject({ paidWithCode: { kobo: 5400000, code: "MAILCODE" } });
		expect(await ticketByCode(env.DB, plusOneTicketCode!)).toMatchObject({ paidWithCode: null });
	});

	it("says nothing about money on a Ticket without a code", async () => {
		const { ticketCode } = await sold({ name: "Kemi Plain", email: "kemi.plain@example.test", phone: "0803 000 0053" });
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000);

		expect(sent[0].text).not.toContain("Paid ₦");
		expect(await ticketByCode(env.DB, ticketCode)).toMatchObject({ paidWithCode: null });
	});

	it("emails a Plus-One who gave an address even when the Guest gave none", async () => {
		await sold({ email: "", plusOne: { name: "Tayo Test", phone: "0803 000 0004", email: "only-plus@example.test" } });
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 10 });

		expect(sent.map((m) => m.to)).toEqual(["only-plus@example.test"]);
	});

	it("skips a Ticket without an email address, without error", async () => {
		await sold({ email: "" });
		await sold({ email: "has-mail@example.test" });
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000);

		expect(sent.map((m) => m.to)).toEqual(["has-mail@example.test"]);
	});

	it("queues one email when the same sale form is submitted twice", async () => {
		const rep = await newRep();
		const input = sale(rep.id, { email: "twice@example.test" });
		await recordAssistedSale(env.DB, input, NOW);
		await recordAssistedSale(env.DB, input, NOW + 1_000);
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000);
		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 120_000);

		expect(sent.map((m) => m.to)).toEqual(["twice@example.test"]);
	});
});

describe("draining the email outbox", () => {
	it("stops at 100 emails in the UTC day, sign-in links included, and sends the rest after midnight UTC", async () => {
		// 98 sign-in links already went out today.
		const links = fakeSender();
		for (let i = 0; i < 98; i++) {
			await sendEmail({ db: env.DB, sender: links.sender }, { to: `staff${i}@example.test`, subject: "Sign in", html: "", text: "" }, {
				template: "signin_link",
				now: NOW + i,
			});
		}
		await sold({ email: "first@example.test" }, NOW + 1_000);
		await sold({ email: "second@example.test" }, NOW + 2_000);
		await sold({ email: "third@example.test" }, NOW + 3_000);
		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };

		expect(await drainEmailOutbox(deps, NOW + 60_000, { maxPerRun: 10 })).toMatchObject({ sent: 2, deferred: 1 });
		expect(sent.map((m) => m.to)).toEqual(["first@example.test", "second@example.test"]);
		expect(await emailsSentToday(env.DB, NOW + 60_000)).toBe(100);

		// Still 3 November in UTC at 00:59 WAT on the 4th: nothing more goes out.
		await drainEmailOutbox(deps, Date.parse("2026-11-04T00:59:00+01:00"), { maxPerRun: 10 });
		expect(sent).toHaveLength(2);

		await drainEmailOutbox(deps, Date.parse("2026-11-04T01:00:00+01:00"), { maxPerRun: 10 });
		expect(sent.map((m) => m.to)).toEqual(["first@example.test", "second@example.test", "third@example.test"]);
	});

	it("sends at most `maxPerRun` emails a run, oldest first", async () => {
		for (const [i, email] of ["a@example.test", "b@example.test", "c@example.test"].entries()) {
			await sold({ email }, NOW + i * 1_000);
		}
		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };

		expect(await drainEmailOutbox(deps, NOW + 60_000)).toMatchObject({ sent: 1 });
		expect(await drainEmailOutbox(deps, NOW + 120_000, { maxPerRun: 2 })).toMatchObject({ sent: 2 });
		expect(sent.map((m) => m.to)).toEqual(["a@example.test", "b@example.test", "c@example.test"]);
	});
});

describe("resending a Ticket", () => {
	const MINUTE = 60_000;

	async function admin() {
		const email = `mail-admin-${++n}@example.test`;
		await addStaff(env.DB, { email, name: "Ola Admin", role: "admin" }, NOW);
		return (await findActiveStaff(env.DB, email))!;
	}

	it("lets the Rep who made the sale send the Ticket again, as a new email", async () => {
		const { rep, ticketCode } = await sold({ email: "again@example.test" });
		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };
		await drainEmailOutbox(deps, NOW + MINUTE);

		expect(await resendTicketEmail(env.DB, ticketCode, rep, NOW + 10 * MINUTE)).toBe("queued");
		await drainEmailOutbox(deps, NOW + 11 * MINUTE);

		expect(sent.map((m) => m.to)).toEqual(["again@example.test", "again@example.test"]);
		expect(sent[1].text).toContain(`${ORIGIN}/t/${ticketCode}`);
		expect(sent[1].idempotencyKey).not.toBe(sent[0].idempotencyKey);
	});

	it("lets an Admin resend any Ticket, and no other Rep", async () => {
		const { ticketCode } = await sold({ email: "theirs@example.test" });
		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };
		await drainEmailOutbox(deps, NOW + MINUTE);

		expect(await resendTicketEmail(env.DB, ticketCode, await newRep("Other Rep"), NOW + 2 * MINUTE)).toBe("not-found");
		await drainEmailOutbox(deps, NOW + 3 * MINUTE);
		expect(sent).toHaveLength(1);

		expect(await resendTicketEmail(env.DB, ticketCode, await admin(), NOW + 4 * MINUTE)).toBe("queued");
		await drainEmailOutbox(deps, NOW + 5 * MINUTE);
		expect(sent).toHaveLength(2);
	});

	it("queues one email however many times Resend is tapped while it waits", async () => {
		const { rep, ticketCode } = await sold({ email: "taps@example.test" });

		expect(await resendTicketEmail(env.DB, ticketCode, rep, NOW + 1_000)).toBe("already-queued");
		const { sent, sender } = fakeSender();
		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + MINUTE, { maxPerRun: 10 });

		expect(sent).toHaveLength(1);
	});

	it("reports where a Ticket's latest email stands", async () => {
		const { ticketCode } = await sold({ email: "status@example.test" });
		const { ticketCode: noEmail } = await sold({ email: "" });
		const bounce = fakeSender(() => ({ ok: false, status: 422, name: "validation_error" }));
		const later = Date.parse("2026-11-04T01:00:00+01:00");

		expect(await ticketEmailStatus(env.DB, noEmail)).toBeNull();
		expect(await ticketEmailStatus(env.DB, ticketCode)).toEqual({ state: "waiting", sendAfter: NOW });
		await drainEmailOutbox({ db: env.DB, sender: bounce.sender, origin: ORIGIN }, NOW + MINUTE);
		expect(await ticketEmailStatus(env.DB, ticketCode)).toMatchObject({ state: "failed" });

		// Resent on a day whose quota is used up: it waits for midnight UTC.
		expect(await resendTicketEmail(env.DB, ticketCode, await admin(), NOW + 3 * MINUTE)).toBe("queued");
		await drainEmailOutbox({ db: env.DB, sender: fakeSender().sender, origin: ORIGIN }, NOW + 4 * MINUTE, { limit: 0 });
		expect(await ticketEmailStatus(env.DB, ticketCode)).toEqual({ state: "waiting", sendAfter: later });

		await drainEmailOutbox({ db: env.DB, sender: fakeSender().sender, origin: ORIGIN }, later);
		expect(await ticketEmailStatus(env.DB, ticketCode)).toMatchObject({ state: "sent" });
	});

	it("records who resent a Ticket in the audit log, and nothing for a refused or repeated tap", async () => {
		const { rep, ticketCode } = await sold({ email: "audited@example.test" });
		const { sender } = fakeSender();
		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + MINUTE);
		const resent = async () => (await listAudit(env.DB, { limit: 500 })).filter((e) => e.action === "ticket.email_resent");
		const before = (await resent()).length;

		expect(await resendTicketEmail(env.DB, ticketCode, await newRep("Nosy Rep"), NOW + 2 * MINUTE)).toBe("not-found");
		expect(await resendTicketEmail(env.DB, ticketCode, rep, NOW + 3 * MINUTE)).toBe("queued");
		expect(await resendTicketEmail(env.DB, ticketCode, rep, NOW + 4 * MINUTE)).toBe("already-queued");

		const entries = await resent();
		expect(entries).toHaveLength(before + 1);
		const ticketId = await env.DB.prepare("SELECT id FROM tickets WHERE code = ?1").bind(ticketCode).first<string>("id");
		expect(entries[0]).toMatchObject({ actorId: rep.id, subject: "ticket", subjectId: ticketId, at: NOW + 3 * MINUTE });
	});

	it("says so when the Ticket has no email address", async () => {
		const { rep, ticketCode } = await sold({ email: "" });

		expect(await resendTicketEmail(env.DB, ticketCode, rep, NOW + MINUTE)).toBe("no-email");
	});

	it("waits for the quota like any Ticket email", async () => {
		const { rep, ticketCode } = await sold({ email: "late-resend@example.test" });
		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };
		await drainEmailOutbox(deps, NOW + MINUTE, { limit: 1 });

		expect(await resendTicketEmail(env.DB, ticketCode, rep, NOW + 2 * MINUTE)).toBe("queued");
		await drainEmailOutbox(deps, NOW + 3 * MINUTE, { limit: 1 });
		expect(sent).toHaveLength(1);

		await drainEmailOutbox(deps, Date.parse("2026-11-04T01:00:00+01:00"), { limit: 1 });
		expect(sent).toHaveLength(2);
	});
});

describe("a failed Ticket email", () => {
	const MINUTE = 60_000;
	const down: SendResult = { ok: false, status: 500, name: "internal_server_error" };

	it("is retried with growing gaps and gives its quota place back meanwhile", async () => {
		await sold({ email: "retry@example.test" });
		let failures = 2;
		const { sent, sender } = fakeSender(() => (failures-- > 0 ? down : { ok: true, id: "re_9" }));
		const deps = { db: env.DB, sender, origin: ORIGIN };
		const t = NOW + MINUTE;

		expect(await drainEmailOutbox(deps, t)).toMatchObject({ sent: 0, retrying: 1 });
		expect(await emailsSentToday(env.DB, t)).toBe(0);
		await drainEmailOutbox(deps, t + MINUTE - 1); // too soon
		expect(sent).toHaveLength(1);

		expect(await drainEmailOutbox(deps, t + MINUTE)).toMatchObject({ retrying: 1 });
		await drainEmailOutbox(deps, t + MINUTE + 5 * MINUTE - 1); // the second gap is longer
		expect(sent).toHaveLength(2);

		expect(await drainEmailOutbox(deps, t + 6 * MINUTE)).toMatchObject({ sent: 1 });
		expect(sent).toHaveLength(3);
	});

	it("goes without the QR image after two failed attempts, so the link still gets through", async () => {
		const { ticketCode } = await sold({ email: "noimage@example.test" });
		const { sent, sender } = fakeSender((m) => (m.attachments ? down : { ok: true, id: "re_10" }));
		const deps = { db: env.DB, sender, origin: ORIGIN };

		await drainEmailOutbox(deps, NOW + MINUTE);
		await drainEmailOutbox(deps, NOW + 2 * MINUTE);
		expect(await drainEmailOutbox(deps, NOW + 7 * MINUTE)).toMatchObject({ sent: 1 });

		const last = sent.at(-1)!;
		expect(sent).toHaveLength(3);
		expect(last.attachments).toBeUndefined();
		expect(last.html).not.toContain("cid:");
		expect(last.html).toContain(`href="${ORIGIN}/t/${ticketCode}"`);
		expect(last.idempotencyKey).not.toBe(sent[0].idempotencyKey);
	});

	it("stops after five attempts", async () => {
		await sold({ email: "never@example.test" });
		const { sent, sender } = fakeSender(() => down);
		const deps = { db: env.DB, sender, origin: ORIGIN };

		let t = NOW + MINUTE;
		const outcomes = [];
		for (let run = 0; run < 12; run++, t += 2 * 60 * MINUTE) outcomes.push(await drainEmailOutbox(deps, t));

		expect(sent).toHaveLength(5);
		expect(outcomes[4]).toMatchObject({ failed: 1 });
	});

	it("is not retried when Resend refuses the address", async () => {
		await sold({ email: "bounce@example.test" });
		const { sent, sender } = fakeSender(() => ({ ok: false, status: 422, name: "validation_error" }));
		const deps = { db: env.DB, sender, origin: ORIGIN };

		expect(await drainEmailOutbox(deps, NOW + MINUTE)).toMatchObject({ failed: 1 });
		await drainEmailOutbox(deps, NOW + 2 * 60 * MINUTE);

		expect(sent).toHaveLength(1);
	});

	it("waits until after midnight UTC when Resend says today's quota is used up", async () => {
		await sold({ email: "q1@example.test" });
		await sold({ email: "q2@example.test" });
		let resendFull = true;
		const { sent, sender } = fakeSender(() =>
			resendFull ? { ok: false, status: 429, name: "daily_quota_exceeded" } : { ok: true, id: "re_11" },
		);
		const deps = { db: env.DB, sender, origin: ORIGIN };

		expect(await drainEmailOutbox(deps, NOW + MINUTE, { maxPerRun: 10 })).toMatchObject({ sent: 0, deferred: 2 });
		expect(sent).toHaveLength(1);
		resendFull = false;
		await drainEmailOutbox(deps, Date.parse("2026-11-04T00:59:00+01:00"), { maxPerRun: 10 });
		expect(sent).toHaveLength(1);

		expect(await drainEmailOutbox(deps, Date.parse("2026-11-04T01:00:00+01:00"), { maxPerRun: 10 })).toMatchObject({
			sent: 2,
		});
	});

	it("is sent again, with the same Idempotency-Key, when the run sending it died", async () => {
		await sold({ email: "died@example.test" });
		// The first run is killed (CPU limit, deploy) while Resend is answering.
		const hung = fakeSender();
		let called!: () => void;
		const reached = new Promise<void>((resolve) => (called = resolve));
		const dying: EmailSender = {
			send(message) {
				hung.sent.push(message);
				called();
				return new Promise<SendResult>(() => {});
			},
		};
		void drainEmailOutbox({ db: env.DB, sender: dying, origin: ORIGIN }, NOW + MINUTE);
		await reached;

		const { sent, sender } = fakeSender();
		const deps = { db: env.DB, sender, origin: ORIGIN };
		await drainEmailOutbox(deps, NOW + 2 * MINUTE); // the row may still be sending
		expect(sent).toHaveLength(0);

		expect(await drainEmailOutbox(deps, NOW + 12 * MINUTE)).toMatchObject({ sent: 1 });
		expect(sent[0].idempotencyKey).toBe(hung.sent[0].idempotencyKey);
	});
});

describe("a Squad member's Ticket", () => {
	let p = 0;
	/** A Squad's form with its own phones, so Squads in this file never share one. */
	const squad = (squadName: string, emails: string[] = ["", "", "", "", ""]) => {
		const phone = () => `0803 500 ${String(++p).padStart(4, "0")}`;
		return {
			squadName,
			lead: { name: "Ada Lead", phone: phone(), email: emails[0] || `lead-${p}@example.test`, mailingList: false },
			members: ["Bisi Two", "Chidi Three", "Dayo Four", "Efe Five"].map((name, i) => ({ name, phone: phone(), email: emails[i + 1] })),
		};
	};

	it("names the Squad on every member's Ticket page, and on no Ticket outside a Squad", async () => {
		const { members } = await paidSquad(squad("Yaba Runners"), NOW);
		const { ticketCode } = await sold({ name: "Solo Guest", phone: "0803 000 0061" });

		for (const m of members) expect(await ticketByCode(env.DB, m.code)).toMatchObject({ name: m.name, squad: "Yaba Runners" });
		expect(await ticketByCode(env.DB, ticketCode)).toMatchObject({ squad: null });
	});

	it("names the Squad in the Ticket email of every member who gave an address, and in no other Ticket email", async () => {
		await paidSquad(squad("Ikeja Lions", ["lion.lead@example.test", "lion.two@example.test", "", "", ""]), NOW);
		await sold({ name: "Solo Mail", phone: "0803 000 0062", email: "solo.mail@example.test" });
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 10 });

		const byAddress = Object.fromEntries(sent.map((m) => [m.to, m]));
		expect(Object.keys(byAddress).sort()).toEqual(["lion.lead@example.test", "lion.two@example.test", "solo.mail@example.test"]);
		for (const to of ["lion.lead@example.test", "lion.two@example.test"]) {
			expect(byAddress[to].text).toContain("Squad: Ikeja Lions");
			expect(byAddress[to].html).toContain("Squad: Ikeja Lions");
		}
		expect(byAddress["solo.mail@example.test"].text).not.toContain("Squad");
	});

	it("asks each member other than the Squad Lead about the Mailing List on their own Ticket page, as a Plus-One is asked", async () => {
		const { members } = await paidSquad(squad("Surulere Six"), NOW);
		const [lead, bisi, chidi] = members;

		for (const m of members.slice(1)) expect(await ticketByCode(env.DB, m.code)).toMatchObject({ mailingList: false });
		expect(await setPlusOneMailingList(env.DB, bisi.code, true, NOW + 1)).toBe("joined");

		expect(await ticketByCode(env.DB, bisi.code)).toMatchObject({ mailingList: true });
		expect(await ticketByCode(env.DB, chidi.code)).toMatchObject({ mailingList: false });
		expect(await setPlusOneMailingList(env.DB, bisi.code, false, NOW + 2)).toBe("left");
		expect(await ticketByCode(env.DB, bisi.code)).toMatchObject({ mailingList: false });
		// The Lead answered when paying: their Ticket page asks nothing and changes nothing.
		expect(await ticketByCode(env.DB, lead.code)).toMatchObject({ mailingList: null });
		expect(await setPlusOneMailingList(env.DB, lead.code, true, NOW + 3)).toBe("not-found");
	});

	it("sends a committee member each guest's Ticket, greeting the member and asking them to forward it to one guest", async () => {
		const admin = await newRep("Ada Admin");
		const issued = await issueCommitteeGuests(
			env.DB,
			{ issueId: crypto.randomUUID(), adminId: admin.id, memberName: "Ada", memberPhone: "0803 555 0201", memberEmail: "ada.mail@example.test", guests: 2 },
			NOW,
		);
		expect(issued.ok).toBe(true);
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 10 });

		const mine = sent.filter((m) => m.to === "ada.mail@example.test");
		expect(mine.map((m) => m.subject).sort()).toEqual(["Ada's Guest 1: a guest ticket for Fit Africa Fest", "Ada's Guest 2: a guest ticket for Fit Africa Fest"]);
		for (const m of mine) {
			expect(m.text).toMatch(/^Hi Ada,/);
			expect(m.text).toContain("Forward this email, or the link below, to one guest.");
			expect(m.html).toContain("Forward this email, or the link below, to one guest.");
		}
	});

	it("sends the ordinary Ticket email once a Committee Guest's Ticket goes to the guest's own address", async () => {
		const email = `committee-admin-${++n}@example.test`;
		await addStaff(env.DB, { email, name: "Ada Admin", role: "admin" }, NOW);
		const admin = (await findActiveStaff(env.DB, email))!;
		await env.DB.prepare("UPDATE settings SET change_deadline_at = ?1 WHERE id = 1").bind(NOW + 86_400_000).run();
		const issued = await issueCommitteeGuests(
			env.DB,
			{ issueId: crypto.randomUUID(), adminId: admin.id, memberName: "Bimpe", memberPhone: "0803 555 0202", memberEmail: "bimpe.mail@example.test", guests: 1 },
			NOW,
		);
		if (!issued.ok) throw new Error("setup");
		expect((await changeContact(env.DB, issued.tickets[0].registrationId, "guest", { phone: "0803 555 0110", email: "real.guest@example.test" }, admin, NOW + 1000)).ok).toBe(true);
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: ORIGIN }, NOW + 60_000, { maxPerRun: 10 });

		const theirs = sent.find((m) => m.to === "real.guest@example.test");
		expect(theirs?.subject).toBe("Your Fit Africa Fest ticket");
		expect(theirs?.text).not.toContain("Forward this email");
	});
});
