import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
	type EnquiryField,
	type EnquiryInput,
	emailEnquiry,
	enquiryProblems,
	ENQUIRY_SENDER,
	enquiryRecipients,
	listEnquiries,
	type PartnerMailer,
	receiveEnquiry,
	setEnquiryRecipients,
} from "../../src/lib/partners/enquiries";

const NOW = Date.parse("2026-10-20T10:00:00+01:00");
const ADMIN_ID = 1;

const sample: EnquiryInput = {
	name: "Sample Person",
	email: "sample.person@example.test",
	phone: "",
	organisation: "Sample Drinks Ltd",
	kind: "sponsor",
	message: "We would like to supply drinks for the evening.",
};

/** A stand-in for the Email Routing binding: records each message, or throws the error Cloudflare would. */
function mailer(fail: Record<string, string> = {}): PartnerMailer & { sent: { from: string; to: string; raw: string }[] } {
	const sent: { from: string; to: string; raw: string }[] = [];
	return {
		sent,
		async send(message) {
			if (fail[message.to]) throw Object.assign(new Error("send failed"), { code: fail[message.to] });
			sent.push(message);
		},
	};
}

/** Reads a raw message the way a mail client would: unfolded headers and the decoded UTF-8 body. */
function read(raw: string) {
	const [head, body] = raw.split("\r\n\r\n");
	const headers = new Map<string, string>();
	for (const line of head.replace(/\r\n[ \t]/g, " ").split("\r\n")) {
		const colon = line.indexOf(":");
		headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
	}
	const decodeWord = (value: string) =>
		value.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g, (_, b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
	const text = new TextDecoder().decode(Uint8Array.from(atob(body.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
	return { header: (name: string) => decodeWord(headers.get(name) ?? ""), headers, text };
}

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM partner_enquiries"),
		env.DB.prepare("UPDATE site_settings SET enquiry_recipients = '[]' WHERE id = 1"),
		env.DB.prepare("DELETE FROM audit_log"),
		env.DB.prepare("DELETE FROM staff"),
		env.DB.prepare("INSERT INTO staff (id, email, name, role, active, created_at) VALUES (?1, 'admin@example.test', 'Sample Admin', 'admin', 1, ?2)").bind(ADMIN_ID, NOW),
	]);
});

describe("receiving an enquiry", () => {
	it("stores a valid enquiry for Admins, newest first, waiting to be emailed", async () => {
		const first = await receiveEnquiry(env.DB, sample, NOW);
		const second = await receiveEnquiry(env.DB, { ...sample, name: "Second Person", kind: "vendor", organisation: "" }, NOW + 1000);

		expect(first.ok && second.ok).toBe(true);
		const list = await listEnquiries(env.DB);
		expect(list.map((e) => e.name)).toEqual(["Second Person", "Sample Person"]);
		expect(list[1]).toMatchObject({
			name: "Sample Person",
			email: "sample.person@example.test",
			phone: null,
			organisation: "Sample Drinks Ltd",
			kind: "sponsor",
			message: "We would like to supply drinks for the evening.",
			createdAt: NOW,
			emailStatus: "pending",
		});
		expect(list[0].organisation).toBeNull();
	});

	it("refuses an enquiry with every field it got wrong, and stores nothing", async () => {
		const wrong = { name: "  ", email: "not-an-email", phone: "call me maybe", organisation: "x".repeat(121), kind: "investor", message: "" };
		const all: EnquiryField[] = ["name", "email", "phone", "organisation", "kind", "message"];

		expect(enquiryProblems(wrong)).toEqual(all);
		expect(enquiryProblems(sample)).toEqual([]);
		expect(await receiveEnquiry(env.DB, wrong, NOW)).toEqual({ ok: false, fields: all });
		expect(await listEnquiries(env.DB)).toEqual([]);
	});

	it("accepts a Nigerian phone number written the usual ways", async () => {
		for (const phone of ["0803 123 4567", "+234 803 123 4567", "08031234567"]) {
			expect((await receiveEnquiry(env.DB, { ...sample, phone }, NOW)).ok, phone).toBe(true);
		}
	});
});

describe("the addresses enquiries go to", () => {
	it("are set by an Admin, one per line, and the change is in the audit log without the addresses", async () => {
		const result = await setEnquiryRecipients(env.DB, " first@example.test \n\nSecond@Example.test\n", ADMIN_ID, NOW);

		expect(result).toEqual({ ok: true, recipients: ["first@example.test", "second@example.test"] });
		expect(await enquiryRecipients(env.DB)).toEqual(["first@example.test", "second@example.test"]);
		const audit = await env.DB.prepare("SELECT actor_id, action, subject_type, subject_id, detail FROM audit_log").all();
		expect(audit.results).toEqual([
			{ actor_id: ADMIN_ID, action: "setting.changed", subject_type: "setting", subject_id: "enquiry_recipients", detail: '{"count":2}' },
		]);
	});

	it("refuse anything that is not an email address, or more than five, and keep the old list", async () => {
		await setEnquiryRecipients(env.DB, "first@example.test", ADMIN_ID, NOW);

		expect(await setEnquiryRecipients(env.DB, "first@example.test\nada at example", ADMIN_ID, NOW)).toEqual({ ok: false, reason: "invalid", bad: ["ada at example"] });
		expect(await setEnquiryRecipients(env.DB, Array.from({ length: 6 }, (_, i) => `p${i}@example.test`).join("\n"), ADMIN_ID, NOW)).toEqual({ ok: false, reason: "too-many" });
		expect(await enquiryRecipients(env.DB)).toEqual(["first@example.test"]);
	});
});

describe("emailing an enquiry", () => {
	async function stored(input: EnquiryInput = sample): Promise<number> {
		const result = await receiveEnquiry(env.DB, input, NOW);
		if (!result.ok) throw new Error("sample enquiry refused");
		return result.id;
	}

	it("sends one message to each address, from the partners address, with replies going to the enquirer", async () => {
		await setEnquiryRecipients(env.DB, "first@example.test\nsecond@example.test", ADMIN_ID, NOW);
		const id = await stored();
		const mail = mailer();

		expect(await emailEnquiry({ db: env.DB, mailer: mail }, id, NOW + 5)).toBe("sent");

		expect(mail.sent.map((m) => [m.from, m.to])).toEqual([
			[ENQUIRY_SENDER, "first@example.test"],
			[ENQUIRY_SENDER, "second@example.test"],
		]);
		const message = read(mail.sent[0].raw);
		expect(message.header("from")).toBe(`Fit Africa Fest <${ENQUIRY_SENDER}>`);
		expect(message.header("to")).toBe("first@example.test");
		expect(message.header("reply-to")).toBe("sample.person@example.test");
		expect(message.header("subject")).toBe("Partner enquiry (Sponsor): Sample Drinks Ltd");
		expect(message.header("message-id")).toMatch(/^<[\w-]+@fitafricafest\.com>$/);
		expect(message.text).toContain("Sample Person");
		expect(message.text).toContain("sample.person@example.test");
		expect(message.text).toContain("We would like to supply drinks for the evening.");
		expect((await listEnquiries(env.DB))[0]).toMatchObject({ emailStatus: "sent", emailedAt: NOW + 5, emailError: null });
	});

	it("keeps the enquiry and records the failure when Cloudflare refuses an address", async () => {
		await setEnquiryRecipients(env.DB, "first@example.test\nunverified@example.test", ADMIN_ID, NOW);
		const id = await stored();

		const outcome = await emailEnquiry({ db: env.DB, mailer: mailer({ "unverified@example.test": "E_RECIPIENT_NOT_ALLOWED" }) }, id, NOW);

		expect(outcome).toBe("failed");
		expect((await listEnquiries(env.DB))[0]).toMatchObject({
			name: "Sample Person",
			emailStatus: "failed",
			emailedAt: null,
			emailError: "unverified@example.test: E_RECIPIENT_NOT_ALLOWED",
		});
	});

	it("records that nothing was sent while no addresses are set", async () => {
		const id = await stored();
		const mail = mailer();

		expect(await emailEnquiry({ db: env.DB, mailer: mail }, id, NOW)).toBe("not-sent");
		expect(mail.sent).toEqual([]);
		expect((await listEnquiries(env.DB))[0].emailStatus).toBe("not-sent");
	});

	it("can be tried again after a failure, but never sends a sent enquiry twice", async () => {
		await setEnquiryRecipients(env.DB, "first@example.test", ADMIN_ID, NOW);
		const id = await stored();
		await emailEnquiry({ db: env.DB, mailer: mailer({ "first@example.test": "E_SENDER_NOT_VERIFIED" }) }, id, NOW);
		const mail = mailer();

		expect(await emailEnquiry({ db: env.DB, mailer: mail }, id, NOW + 60_000)).toBe("sent");
		expect(await emailEnquiry({ db: env.DB, mailer: mail }, id, NOW + 120_000)).toBe("busy");
		expect(mail.sent).toHaveLength(1);
	});

	it("puts nothing the enquirer typed into a header of its own, and carries non-English names intact", async () => {
		await setEnquiryRecipients(env.DB, "first@example.test", ADMIN_ID, NOW);
		const id = await stored({ ...sample, name: "Adébáyọ̀ Sample", organisation: "Evil\r\nBcc: victim@example.test" });
		const mail = mailer();

		await emailEnquiry({ db: env.DB, mailer: mail }, id, NOW);

		const message = read(mail.sent[0].raw);
		expect(message.headers.has("bcc")).toBe(false);
		expect(message.header("subject")).toBe("Partner enquiry (Sponsor): Evil Bcc: victim@example.test");
		expect(message.text).toContain("Adébáyọ̀ Sample");
	});
});
