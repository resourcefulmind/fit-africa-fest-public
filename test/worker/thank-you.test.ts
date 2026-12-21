import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import type { StaffMember } from "../../src/lib/auth/roles";
import { issueCommitteeGuests } from "../../src/lib/committee/issue";
import { claimCheckIn } from "../../src/lib/door/checkins";
import { sendEmail } from "../../src/lib/email/quota";
import type { EmailMessage, EmailSender } from "../../src/lib/email/sender";
import { drainEmailOutbox, THANK_YOU_EMAIL_RESERVE } from "../../src/lib/outbox/email";
import type { PlusOneInput } from "../../src/lib/sales/plus-one";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass } from "../../src/lib/sweat/passes";
import { thankYouRecipients, type ThankYouRecipient } from "../../src/lib/thank-you/recipients";
import { queueThankYouEmails, sendThankYouTestBatch, thankYouStatus } from "../../src/lib/thank-you/send";

const NOW = Date.parse("2026-11-20T12:00:00+01:00");
const EVENING = Date.parse("2026-12-06T02:00:00+01:00");
const at = (lagos: string, day = "05") => Date.parse(`2026-12-${day}T${lagos}:00+01:00`);
const PHONE = "door-phone-thanks-01";
let n = 0;

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare("DELETE FROM outbox"),
		env.DB.prepare("DELETE FROM thank_you_emails"),
		env.DB.prepare("DELETE FROM checkins"),
		env.DB.prepare("DELETE FROM checkin_conflicts"),
		env.DB.prepare("DELETE FROM payments"),
		env.DB.prepare("DELETE FROM tickets"),
		env.DB.prepare("DELETE FROM sweat_passes"),
		env.DB.prepare("DELETE FROM handovers"),
		env.DB.prepare("DELETE FROM registrations"),
		env.DB.prepare("DELETE FROM committee_issues"),
		env.DB.prepare("DELETE FROM audit_log"),
	]);
});

async function staff(role: StaffMember["role"]): Promise<StaffMember> {
	const email = `thanks-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name: `Thanks ${role} ${n}`, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

const phone = () => `0803 400 ${String(++n).padStart(4, "0")}`;

async function pass(name: string, email: string, opts: { forMinor?: boolean; mailingList?: boolean; phone?: string; at?: number } = {}) {
	const result = await createSweatPass(
		env.DB,
		{ name, phone: opts.phone ?? phone(), email, forMinor: opts.forMinor ?? false, mailingList: opts.mailingList ?? false },
		opts.at ?? NOW,
	);
	if (!result.ok) throw new Error(`setup: pass ${result.reason}`);
	return result.code;
}

async function sale(name: string, email: string, opts: { plusOne?: PlusOneInput; mailingList?: boolean; phone?: string } = {}) {
	const rep = await staff("rep");
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name,
			phone: opts.phone ?? phone(),
			email,
			payment: "cash",
			note: "",
			mailingList: opts.mailingList ?? false,
			plusOne: opts.plusOne ?? null,
		},
		NOW,
	);
	if (!result.ok) throw new Error("setup: sale");
	return result;
}

async function checkIn(part: "sweat" | "rave", code: string, when: number) {
	await claimCheckIn(env.DB, await staff("door"), PHONE, { part, code, at: when }, EVENING);
}

async function recipient(email: string): Promise<ThankYouRecipient | undefined> {
	return (await thankYouRecipients(env.DB)).find((r) => r.email === email);
}

describe("who gets which Thank-you Email", () => {
	it("gives someone who came to the Morning Workout Email A with their Gate Time and Place in the Morning Line", async () => {
		const ada = await pass("Ada Obi", "ada@example.test", { mailingList: true });
		const bayo = await pass("Bayo Lawal", "bayo@example.test");
		await checkIn("sweat", bayo, at("07:20"));
		await checkIn("sweat", ada, at("07:43"));

		expect(await recipient("ada@example.test")).toEqual({
			email: "ada@example.test",
			version: "A",
			audience: "adult",
			name: "Ada",
			children: [],
			alsoRave: false,
			gateAt: at("07:43"),
			morningPlace: 2,
			signedUpAt: NOW,
			mailingList: true,
		});
		expect(await recipient("bayo@example.test")).toMatchObject({ version: "A", morningPlace: 1, mailingList: false });
	});

	it("gives someone who came only to the after party Email B with their after-party Gate Time", async () => {
		const chidi = await sale("Chidi Okafor", "chidi@example.test", { mailingList: true });
		await checkIn("rave", chidi.ticketCode, at("22:15"));

		expect(await recipient("chidi@example.test")).toMatchObject({
			version: "B",
			audience: "adult",
			name: "Chidi",
			gateAt: at("22:15"),
			morningPlace: null,
			mailingList: true,
		});
	});

	it("gives someone who signed up and did not come Email C with when they signed up, and a Ticket holder the Ticket wording", async () => {
		const signedUp = Date.parse("2026-11-26T23:14:00+01:00");
		await pass("Dupe Bello", "dupe@example.test", { at: signedUp });
		await sale("Emeka Eze", "emeka@example.test");

		expect(await recipient("dupe@example.test")).toMatchObject({ version: "C", audience: "adult", name: "Dupe", gateAt: null, signedUpAt: signedUp });
		expect(await recipient("emeka@example.test")).toMatchObject({ version: "C", audience: "ticket", name: "Emeka", signedUpAt: null });
	});

	it("sends one email to an address two people share, named for the one who came, telling only their own day", async () => {
		const sold = await sale("Femi Ade", "home@example.test", { plusOne: { name: "Gbemi Ade", phone: phone(), email: "home@example.test" } });
		await checkIn("sweat", sold.plusOneTicketCode!, at("08:05"));
		await checkIn("rave", sold.ticketCode, at("21:50"));

		const home = (await thankYouRecipients(env.DB)).filter((r) => r.email === "home@example.test");
		expect(home).toEqual([expect.objectContaining({ version: "A", name: "Gbemi", alsoRave: false, gateAt: at("08:05"), morningPlace: 1 })]);
	});

	it("tells someone who came to both halves of the day that they stayed for the after party", async () => {
		const sold = await sale("Jide Ola", "jide@example.test");
		await checkIn("sweat", sold.ticketCode, at("07:55"));
		await checkIn("rave", sold.ticketCode, at("22:40"));

		expect(await recipient("jide@example.test")).toMatchObject({ version: "A", alsoRave: true });
	});

	it("greets the same person every time when two people at one address did not come", async () => {
		await sale("Zainab Musa", "shared@example.test");
		await sale("Amaka Musa", "shared@example.test");

		expect(await recipient("shared@example.test")).toMatchObject({ version: "C", audience: "ticket", name: "Amaka" });
	});

	it("names the children who came with a parent, and writes to the parent of children who came alone", async () => {
		const parentPhone = phone();
		await pass("Funmi Ojo", "funmi@example.test", { phone: parentPhone });
		const tobi = await pass("Tobi Ojo", "funmi@example.test", { phone: parentPhone, forMinor: true });
		const funmi = (await env.DB.prepare("SELECT code FROM sweat_passes WHERE name = 'Funmi Ojo'").first<{ code: string }>())!.code;
		await checkIn("sweat", funmi, at("07:30"));
		await checkIn("sweat", tobi, at("07:31"));

		const guardianPhone = phone();
		const kemi = await pass("Kemi Musa", "guardian@example.test", { phone: guardianPhone, forMinor: true });
		const lanre = await pass("Lanre Musa", "guardian@example.test", { phone: guardianPhone, forMinor: true });
		await checkIn("sweat", lanre, at("09:00"));
		await checkIn("sweat", kemi, at("09:02"));

		expect(await recipient("funmi@example.test")).toMatchObject({ version: "A", audience: "adult", name: "Funmi", children: ["Tobi"], gateAt: at("07:30") });
		expect(await recipient("guardian@example.test")).toMatchObject({
			version: "A",
			audience: "child",
			name: "Lanre and Kemi",
			gateAt: at("09:00"),
			morningPlace: 3,
		});
	});

	it("writes to the person named on a child's pass that is alone at its address, since that is most often an adult who ticked the box for a child", async () => {
		const sola = await pass("Sola Bello", "solabello@example.test", { forMinor: true, at: at("21:05", "02") });
		await checkIn("sweat", sola, at("08:10"));
		await pass("Bisi Ade", "bisiade@example.test", { forMinor: true, at: at("06:40", "03") });

		expect(await recipient("solabello@example.test")).toMatchObject({
			version: "A",
			audience: "adult",
			name: "Sola",
			children: [],
			gateAt: at("08:10"),
			morningPlace: 1,
			signedUpAt: at("21:05", "02"),
		});
		expect(await recipient("bisiade@example.test")).toMatchObject({ version: "C", audience: "adult", name: "Bisi", signedUpAt: at("06:40", "03") });

		// With anyone else at the address, a child's pass is a child's: the parent who stayed home is written to.
		await pass("Yemi Cole", "yemicole@example.test");
		const dayo = await pass("Dayo Cole", "yemicole@example.test", { forMinor: true });
		await checkIn("sweat", dayo, at("08:20"));
		expect(await recipient("yemicole@example.test")).toMatchObject({ version: "A", audience: "child", name: "Dayo", gateAt: at("08:20"), morningPlace: 2 });
	});

	it("greets people by a tidy first name: capitals and lower case set right, emoji dropped, chosen spellings kept", async () => {
		await pass("OLADIPO Adeyemi", "oladipo@example.test");
		await pass("chioma obi", "chioma@example.test");
		await pass("Its.sunny💕", "sunny@example.test");
		await pass("👑 Tolu Ade", "tolu@example.test");
		await pass("BigMaN", "bigman@example.test");
		await pass("Tèmi Ade", "temi@example.test");
		const kemi = await pass("KEMI Musa", "musa@example.test", { forMinor: true });
		const lanre = await pass("lanre Musa", "musa@example.test", { forMinor: true });
		await checkIn("sweat", kemi, at("09:00"));
		await checkIn("sweat", lanre, at("09:01"));

		const greeted = async (email: string) => (await recipient(email))?.name;
		expect(await greeted("oladipo@example.test")).toBe("Oladipo");
		expect(await greeted("chioma@example.test")).toBe("Chioma");
		expect(await greeted("sunny@example.test")).toBe("Its.sunny");
		expect(await greeted("tolu@example.test")).toBe("Tolu");
		expect(await greeted("bigman@example.test")).toBe("BigMaN");
		expect(await greeted("temi@example.test")).toBe("Tèmi");
		expect(await greeted("musa@example.test")).toBe("Kemi and Lanre");
	});

	it("tidies names with hyphens, apostrophes and every kind of emoji, and the children an adult brought", async () => {
		await pass("ADE-OLA Bello", "adeola@example.test");
		await pass("O'NEIL Okafor", "oneil@example.test");
		await pass("MAMA'S Kitchen", "mama@example.test");
		await pass("Tolu💕Ade", "toluade@example.test");
		await pass("Femi👍🏽 Bello", "femi@example.test");
		await pass("Ngozi🇳🇬", "ngozi@example.test");
		await pass("IK Obi", "ik@example.test");
		const parentPhone = phone();
		const funmi = await pass("Funmi Ojo", "ojo@example.test", { phone: parentPhone });
		const tobi = await pass("TOBI Ojo", "ojo@example.test", { phone: parentPhone, forMinor: true });
		await checkIn("sweat", funmi, at("07:30"));
		await checkIn("sweat", tobi, at("07:31"));

		const greeted = async (email: string) => (await recipient(email))?.name;
		expect(await greeted("adeola@example.test")).toBe("Ade-Ola");
		expect(await greeted("oneil@example.test")).toBe("O'Neil");
		expect(await greeted("mama@example.test")).toBe("Mama's");
		expect(await greeted("toluade@example.test")).toBe("Tolu");
		expect(await greeted("femi@example.test")).toBe("Femi");
		expect(await greeted("ngozi@example.test")).toBe("Ngozi");
		expect(await greeted("ik@example.test")).toBe("IK");
		expect(await recipient("ojo@example.test")).toMatchObject({ name: "Funmi", children: ["Tobi"] });
	});

	it("leaves out committee members' own addresses and cancelled Registrations", async () => {
		const admin = await staff("admin");
		await issueCommitteeGuests(
			env.DB,
			{ issueId: crypto.randomUUID(), adminId: admin.id, memberName: "Ada", memberPhone: phone(), memberEmail: "Ada@Example.test", guests: 2 },
			NOW,
		);
		const cancelled = await sale("Hassan Bello", "hassan@example.test");
		await cancelRegistration(env.DB, cancelled.registrationId, { note: "Asked on WhatsApp", confirmed: true }, admin, NOW);

		const emails = (await thankYouRecipients(env.DB)).map((r) => r.email);
		expect(emails).not.toContain("ada@example.test");
		expect(emails).not.toContain("hassan@example.test");
	});

	it("counts the morning Check-in of a Free Workout Pass that was upgraded to a Ticket", async () => {
		const ifeoluwaPhone = phone();
		const code = await pass("Ifeoluwa Ade", "ife@example.test", { phone: ifeoluwaPhone });
		await checkIn("sweat", code, at("07:50"));
		await sale("Ifeoluwa Ade", "ife@example.test", { phone: ifeoluwaPhone });

		expect(await recipient("ife@example.test")).toMatchObject({ version: "A", name: "Ifeoluwa", gateAt: at("07:50") });
	});

	it("tells the after party to someone who came in the morning on their pass and at night on the Ticket it was upgraded to", async () => {
		const tundePhone = phone();
		const code = await pass("Tunde Bakare", "tunde@example.test", { phone: tundePhone });
		await checkIn("sweat", code, at("07:35"));
		const sold = await sale("Tunde Bakare", "tunde@example.test", { phone: tundePhone });
		await checkIn("rave", sold.ticketCode, at("22:05"));

		expect(await recipient("tunde@example.test")).toMatchObject({ version: "A", name: "Tunde", alsoRave: true, gateAt: at("07:35") });
	});
});

const DRIVE = "https://drive.google.com/drive/folders/fit-africa-fest-2026";
const SEND_DAY = Date.parse("2026-12-10T09:00:00+01:00");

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

describe("sending the Thank-you Emails", () => {
	it("queues one Thank-you Email per address once, and none for a skipped address", async () => {
		const admin = await staff("admin");
		await pass("Ada Obi", "a@example.test");
		await pass("Bayo Lawal", "b@example.test");
		await pass("Chi Okeke", "c@example.test");

		expect(await queueThankYouEmails(env.DB, { driveLink: DRIVE, skip: ["b@example.test"], adminId: admin.id }, SEND_DAY)).toEqual({
			ok: true,
			queued: 2,
			skipped: 1,
		});
		expect(await queueThankYouEmails(env.DB, { driveLink: DRIVE, skip: [], adminId: admin.id }, SEND_DAY)).toEqual({ ok: true, queued: 0, skipped: 0 });
		expect((await thankYouStatus(env.DB)).map(({ email, state }) => ({ email, state }))).toEqual([
			{ email: "a@example.test", state: "waiting" },
			{ email: "b@example.test", state: "skipped" },
			{ email: "c@example.test", state: "waiting" },
		]);
	});

	it("refuses a link that is not a Google Drive link, and queues nothing", async () => {
		const admin = await staff("admin");
		await pass("Ada Obi", "a@example.test");

		expect(await queueThankYouEmails(env.DB, { driveLink: "https://example.test/photos", skip: [], adminId: admin.id }, SEND_DAY)).toEqual({
			ok: false,
			reason: "drive-link",
		});
		expect(await thankYouStatus(env.DB)).toEqual([]);
	});

	it("sends Thank-you Emails after every other waiting email, with replies going to hello@fitafricafest.com", async () => {
		const admin = await staff("admin");
		await pass("Ada Obi", "a@example.test");
		await queueThankYouEmails(env.DB, { driveLink: DRIVE, skip: [], adminId: admin.id }, SEND_DAY);
		const { sent, sender } = fakeSender();

		await drainEmailOutbox({ db: env.DB, sender, origin: "https://fitafricafest.com" }, SEND_DAY, { maxPerRun: 10 });

		expect(sent.map((m) => m.subject)).toEqual(["You're in: your Fit Africa Fest Free Workout Pass", "You signed up at 12pm. We still want to thank you"]);
		expect(sent[1]).toMatchObject({ to: "a@example.test", replyTo: "hello@fitafricafest.com" });
		expect((await thankYouStatus(env.DB))[0]).toMatchObject({ state: "sent" });
	});

	it("keeps the last places of the day for sign-in links", async () => {
		const admin = await staff("admin");
		await pass("Ada Obi", "a@example.test");
		await env.DB.prepare("DELETE FROM outbox").run();
		await queueThankYouEmails(env.DB, { driveLink: DRIVE, skip: [], adminId: admin.id }, SEND_DAY);
		const { sent, sender } = fakeSender();
		const message = { to: "x@example.test", subject: "S", html: "<p>H</p>", text: "T" };
		for (let i = 0; i < 100 - THANK_YOU_EMAIL_RESERVE; i++) await sendEmail({ db: env.DB, sender }, message, { template: "signin_link", now: SEND_DAY });
		sent.length = 0;

		const summary = await drainEmailOutbox({ db: env.DB, sender, origin: "https://fitafricafest.com" }, SEND_DAY, { maxPerRun: 10 });
		expect(summary).toMatchObject({ sent: 0, deferred: 1 });
		expect(await sendEmail({ db: env.DB, sender }, message, { template: "signin_link", now: SEND_DAY })).toBe("sent");
	});

	it("sends the test batch: one of each version to hello@fitafricafest.com", async () => {
		const { sent, sender } = fakeSender();

		expect(await sendThankYouTestBatch({ db: env.DB, sender }, DRIVE, SEND_DAY)).toEqual({ ok: true, sent: 7 });
		expect(new Set(sent.map((m) => m.to))).toEqual(new Set(["hello@fitafricafest.com"]));
		expect(sent.every((m) => m.replyTo === "hello@fitafricafest.com" && m.text.includes(DRIVE))).toBe(true);
		expect(sent.map((m) => m.subject.slice(0, m.subject.indexOf("]") + 1))).toEqual([
			"[Test A]",
			"[Test A, after party and a child]",
			"[Test A, child]",
			"[Test B]",
			"[Test C]",
			"[Test C, child]",
			"[Test C, Ticket holder]",
		]);
	});
});
