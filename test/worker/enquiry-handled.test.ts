import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { StaffMember } from "../../src/lib/auth/roles";
import { addStaff, findActiveStaff, removeStaff } from "../../src/lib/auth/staff";
import { listEnquiries, markEnquiryHandled, receiveEnquiry } from "../../src/lib/partners/enquiries";

const NOW = Date.parse("2026-11-15T14:20:00+01:00");
let n = 0;

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM partner_enquiries"), env.DB.prepare("DELETE FROM audit_log")]);
});

async function staff(role: StaffMember["role"]): Promise<StaffMember> {
	const email = `handled-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name: `Handled ${role} ${n}`, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function enquiry(): Promise<number> {
	const result = await receiveEnquiry(
		env.DB,
		{ name: "Sample Partner", email: "partner@example.test", phone: null, organisation: "Sample Drinks Ltd", kind: "sponsor", message: "Hello." },
		NOW - 3_600_000,
	);
	if (!result.ok) throw new Error("setup");
	return result.id;
}

const handledLog = () =>
	env.DB.prepare(
		`SELECT actor_id AS actorId, subject_type AS subject, subject_id AS subjectId, detail
		   FROM audit_log WHERE action = 'enquiry.handled'`,
	).all<{ actorId: number; subject: string; subjectId: string; detail: string | null }>();

describe("marking a Partner enquiry handled", () => {
	it("records which Admin did it and when, and logs it with no personal data", async () => {
		const admin = await staff("admin");
		const id = await enquiry();

		expect(await markEnquiryHandled(env.DB, id, admin, NOW)).toEqual({ ok: true });

		const [listed] = await listEnquiries(env.DB);
		expect(listed.handled).toEqual({ at: NOW, byName: admin.name });
		expect((await handledLog()).results).toEqual([{ actorId: admin.id, subject: "enquiry", subjectId: String(id), detail: null }]);
	});

	it("is idempotent: a second tap, or a second Admin, changes nothing and logs nothing more", async () => {
		const first = await staff("admin");
		const second = await staff("admin");
		const id = await enquiry();

		expect(await markEnquiryHandled(env.DB, id, first, NOW)).toEqual({ ok: true });
		expect(await markEnquiryHandled(env.DB, id, first, NOW + 1)).toEqual({ ok: false, reason: "already-handled" });
		expect(await markEnquiryHandled(env.DB, id, second, NOW + 2)).toEqual({ ok: false, reason: "already-handled" });

		const [listed] = await listEnquiries(env.DB);
		expect(listed.handled).toEqual({ at: NOW, byName: first.name });
		expect((await handledLog()).results).toHaveLength(1);
	});

	it("is for Admins only: a Rep, a Rep claiming to be an Admin and a removed Admin are refused with nothing written", async () => {
		const rep = await staff("rep");
		const removed = await staff("admin");
		await removeStaff(env.DB, removed.id, null, NOW);
		const id = await enquiry();

		expect(await markEnquiryHandled(env.DB, id, rep, NOW)).toEqual({ ok: false, reason: "forbidden" });
		const forged: StaffMember = { ...rep, role: "admin" };
		expect(await markEnquiryHandled(env.DB, id, forged, NOW)).toEqual({ ok: false, reason: "forbidden" });
		expect(await markEnquiryHandled(env.DB, id, removed, NOW)).toEqual({ ok: false, reason: "forbidden" });

		const [listed] = await listEnquiries(env.DB);
		expect(listed.handled).toBeNull();
		expect((await handledLog()).results).toEqual([]);
	});

	it("says when there is no such enquiry", async () => {
		const admin = await staff("admin");
		expect(await markEnquiryHandled(env.DB, 999_999, admin, NOW)).toEqual({ ok: false, reason: "not-found" });
		expect((await handledLog()).results).toEqual([]);
	});
});
