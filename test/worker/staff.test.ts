import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
	addStaff,
	bootstrapAdmins,
	changeRole,
	findActiveStaff,
	listStaff,
	removeStaff,
} from "../../src/lib/auth/staff";

const NOW = Date.parse("2026-10-20T10:00:00+01:00");
let n = 0;
const unique = (prefix: string) => `${prefix}-${++n}@example.test`;

describe("staff allowlist", () => {
	it("adds a staff member by email, normalising the address", async () => {
		const email = unique("rep");
		const added = await addStaff(env.DB, { email: `  ${email.toUpperCase()} `, name: "Ada", role: "rep" }, NOW);

		expect(added).toMatchObject({ ok: true });
		expect(await findActiveStaff(env.DB, email)).toMatchObject({ email, name: "Ada", role: "rep" });
		expect((await listStaff(env.DB)).map((s) => s.email)).toContain(email);
	});

	it("refuses an address that is already on the list, or is not an address", async () => {
		const email = unique("dup");
		await addStaff(env.DB, { email, name: "One", role: "door" }, NOW);

		expect(await addStaff(env.DB, { email, name: "Two", role: "rep" }, NOW)).toEqual({ ok: false, reason: "exists" });
		expect(await addStaff(env.DB, { email: "not-an-email", name: "X", role: "rep" }, NOW)).toEqual({
			ok: false,
			reason: "invalid",
		});
		expect(await addStaff(env.DB, { email: unique("x"), name: " ", role: "rep" }, NOW)).toEqual({
			ok: false,
			reason: "invalid",
		});
	});

	it("changes a staff member's role", async () => {
		const email = unique("door");
		await addStaff(env.DB, { email, name: "Bola", role: "door" }, NOW);
		const { id } = (await findActiveStaff(env.DB, email))!;

		expect(await changeRole(env.DB, id, "rep")).toEqual({ ok: true });
		expect(await findActiveStaff(env.DB, email)).toMatchObject({ role: "rep" });
	});

	it("removes a staff member from the allowlist, and adding them again restores them", async () => {
		const email = unique("gone");
		await addStaff(env.DB, { email, name: "Chi", role: "rep" }, NOW);
		const { id } = (await findActiveStaff(env.DB, email))!;

		expect(await removeStaff(env.DB, id)).toEqual({ ok: true });
		expect(await findActiveStaff(env.DB, email)).toBeNull();
		expect((await listStaff(env.DB)).map((s) => s.email)).not.toContain(email);

		expect(await addStaff(env.DB, { email, name: "Chi", role: "door" }, NOW)).toMatchObject({ ok: true });
		expect(await findActiveStaff(env.DB, email)).toMatchObject({ role: "door" });
	});

	it("never removes or demotes the last Admin", async () => {
		await env.DB.prepare("UPDATE staff SET active = 0 WHERE role = 'admin'").run();
		const email = unique("admin");
		await addStaff(env.DB, { email, name: "Opeyemi", role: "admin" }, NOW);
		const { id } = (await findActiveStaff(env.DB, email))!;

		expect(await removeStaff(env.DB, id)).toEqual({ ok: false, reason: "last-admin" });
		expect(await changeRole(env.DB, id, "rep")).toEqual({ ok: false, reason: "last-admin" });
		expect(await findActiveStaff(env.DB, email)).toMatchObject({ role: "admin" });

		const second = unique("admin");
		await addStaff(env.DB, { email: second, name: "Bimpe", role: "admin" }, NOW);
		expect(await changeRole(env.DB, id, "rep")).toEqual({ ok: true });
	});
});

describe("bootstrap Admins", () => {
	it("adds each listed address as an Admin", async () => {
		const a = unique("boot");
		const b = unique("boot");
		await bootstrapAdmins(env.DB, ` ${a}, ${b.toUpperCase()} ,, `, NOW);

		expect(await findActiveStaff(env.DB, a)).toMatchObject({ role: "admin" });
		expect(await findActiveStaff(env.DB, b)).toMatchObject({ role: "admin" });
	});

	it("leaves an existing staff member as they are, so a removed Admin stays removed", async () => {
		const kept = unique("boot-kept");
		const removed = unique("boot-removed");
		await bootstrapAdmins(env.DB, `${kept},${removed}`, NOW);
		await changeRole(env.DB, (await findActiveStaff(env.DB, kept))!.id, "rep");
		await removeStaff(env.DB, (await findActiveStaff(env.DB, removed))!.id);

		await bootstrapAdmins(env.DB, `${kept},${removed}`, NOW);

		expect(await findActiveStaff(env.DB, kept)).toMatchObject({ role: "rep" });
		expect(await findActiveStaff(env.DB, removed)).toBeNull();
	});

	it("does nothing when the secret is unset", async () => {
		const before = (await listStaff(env.DB)).length;
		await bootstrapAdmins(env.DB, undefined, NOW);
		expect((await listStaff(env.DB)).length).toBe(before);
	});
});
