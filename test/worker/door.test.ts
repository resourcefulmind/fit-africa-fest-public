import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { doorEntries, doorList } from "../../src/lib/door/list";
import { clockWarning, decide, partAt, readCode, type DoorEntry } from "../../src/lib/door/rules";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass, type SweatPassInput } from "../../src/lib/sweat/passes";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const at = (lagos: string) => Date.parse(`2026-12-05T${lagos}:00+01:00`);
let n = 0;

async function staff(role: "admin" | "rep") {
	const email = `door-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name: `Door ${role}`, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function sale(name: string, phone: string, plusOne?: { name: string; phone: string }) {
	const rep = await staff("rep");
	const result = await recordAssistedSale(
		env.DB,
		{
			saleId: crypto.randomUUID(),
			repId: rep.id,
			name,
			phone,
			email: "",
			payment: "cash",
			note: "",
			mailingList: false,
			...(plusOne ? { plusOne: { ...plusOne, email: "" } } : {}),
		},
		NOW,
	);
	if (!result.ok) throw new Error("setup: sale");
	return result;
}

async function pass(overrides: Partial<SweatPassInput> = {}) {
	const result = await createSweatPass(
		env.DB,
		{ name: "Bisi Sweat", phone: `0803 500 ${String(++n).padStart(4, "0")}`, email: `door-${n}@example.test`, forMinor: false, mailingList: false, ...overrides },
		NOW,
	);
	if (!result.ok) throw new Error(`setup: ${result.reason}`);
	return result.code;
}

const byCode = (entries: DoorEntry[], code: string) => entries.find((e) => e.code === code);

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM outbox"), env.DB.prepare("DELETE FROM sweat_passes")]);
});

describe("the Door list", () => {
	it("holds each Ticket and Sweat Pass with the phone's last 4 digits, and never a full phone or an email", async () => {
		const sold = await sale("Ada Guest", "0803 600 1234", { name: "Tunde Plus", phone: "0803 600 5678" });
		const child = await pass({ name: "Tolu Sweat", phone: "0803 600 9012", forMinor: true });
		const list = await doorList(env.DB);

		const guest = byCode(list, sold.ticketCode);
		expect(guest).toEqual({ code: sold.ticketCode, name: "Ada Guest", kind: "guest", last4: "1234", minor: false, status: "ok" });
		expect(list.find((e) => e.name === "Tunde Plus")).toMatchObject({ kind: "plus_one", last4: "5678", status: "ok" });
		expect(byCode(list, child)).toEqual({ code: child, name: "Tolu Sweat", kind: "sweat", last4: "9012", minor: true, status: "ok" });
		expect(JSON.stringify(list)).not.toMatch(/2348036|@example\.test/);
	});

	it("keeps a cancelled Ticket, marked cancelled, and gives the Sweat Pass back once its upgrade is cancelled", async () => {
		const code = await pass({ phone: "0803 600 2222" });
		const sold = await sale("Ada Upgrade", "0803 600 2222");
		expect(byCode(await doorList(env.DB), code)?.status).toBe("upgraded");

		await cancelRegistration(env.DB, sold.registrationId, { note: "Asked on WhatsApp", confirmed: true }, await staff("admin"), NOW + 60_000);

		const list = await doorList(env.DB);
		expect(byCode(list, sold.ticketCode)?.status).toBe("cancelled");
		expect(byCode(list, code)?.status).toBe("ok");
	});

	it("finds one entry by the 8 characters under its QR, from either table", async () => {
		const sold = await sale("Ada Typed", "0803 600 3333");
		const code = await pass();

		expect(await doorEntries(env.DB, sold.ticketCode.slice(0, 8))).toMatchObject([{ code: sold.ticketCode, kind: "guest" }]);
		expect(await doorEntries(env.DB, code)).toMatchObject([{ code, kind: "sweat" }]);
		expect(await doorEntries(env.DB, "ABC")).toEqual([]);
		expect(await doorEntries(env.DB, "abcdefgh")).toEqual([]);
	});
});

describe("the Door's rules", () => {
	const guest: DoorEntry = { code: "A".repeat(26), name: "Ada Guest", kind: "guest", last4: "1234", minor: false, status: "ok" };
	const plusOne: DoorEntry = { ...guest, kind: "plus_one", name: "Tunde Plus" };
	const sweat: DoorEntry = { ...guest, kind: "sweat", name: "Bisi Sweat" };

	it("reads The Sweat as 05:00 to 11:00 Lagos time on any day, and The Rave as the rest, past midnight too", () => {
		expect(partAt(at("04:59"))).toBe("rave");
		expect(partAt(at("05:00"))).toBe("sweat");
		expect(partAt(at("10:59"))).toBe("sweat");
		expect(partAt(at("11:00"))).toBe("rave");
		expect(partAt(Date.parse("2026-12-06T03:30:00+01:00"))).toBe("rave");
		expect(partAt(Date.parse("2026-11-28T09:00:00+01:00"))).toBe("sweat");
	});

	it("gives everyone the workout band at The Sweat, and Guests and Plus-Ones their own band at The Rave", () => {
		expect(decide(guest, "sweat", null)).toEqual({ admit: true, tone: "workout", title: "Guest", name: "Ada Guest", lines: ["Workout wristband"] });
		expect(decide({ ...sweat, minor: true }, "sweat", null)).toMatchObject({ admit: true, tone: "workout", title: "Free Workout Pass", lines: ["Under 18", "Workout wristband"] });
		expect(decide(guest, "rave", null)).toMatchObject({ admit: true, tone: "guest", title: "Guest", lines: ["Neon wristband"] });
		expect(decide(plusOne, "rave", null)).toMatchObject({ admit: true, tone: "plus_one", title: "Plus-One", lines: ["Blue wristband"] });
	});

	it("checks a Ticket in once to each half of the day", () => {
		expect(decide(guest, "rave", at("06:42"))).toMatchObject({ admit: false, tone: "stop", title: "Already checked in", lines: ["Checked in to The Rave at 6:42am."] });
		expect(decide(guest, "sweat", at("06:42"))).toMatchObject({ admit: false, title: "Already checked in" });
	});

	it("refuses a Sweat Pass at The Rave, a cancelled Ticket and an unknown code, and sends an upgraded pass to its Ticket", () => {
		expect(decide(sweat, "rave", null)).toMatchObject({ admit: false, tone: "stop", title: "Free Workout Pass: morning only", name: "Bisi Sweat" });
		expect(decide({ ...guest, status: "cancelled" }, "sweat", null)).toMatchObject({ admit: false, tone: "stop", title: "Cancelled" });
		expect(decide(undefined, "sweat", null)).toMatchObject({ admit: false, tone: "stop", title: "Not on this phone's list", name: null });
		expect(decide({ ...sweat, status: "upgraded" }, "sweat", null)).toMatchObject({ admit: false, tone: "note", title: "Upgraded: scan their Ticket" });
		expect(decide({ ...sweat, status: "upgraded" }, "rave", null)).toMatchObject({ title: "Upgraded: scan their Ticket" });
	});

	it("tells Door Staff when the phone's clock is more than 5 minutes off the server's", () => {
		expect(clockWarning(4 * 60_000)).toBeNull();
		expect(clockWarning(-4 * 60_000)).toBeNull();
		expect(clockWarning(12 * 60_000)).toBe("This phone's clock is 12 minutes behind, so the Door can show the wrong half of the day. Turn on automatic date and time in Settings.");
		expect(clockWarning(-3 * 3_600_000)).toMatch(/^This phone's clock is 3 hours ahead,/);
		expect(clockWarning(-38 * 86_400_000)).toMatch(/^This phone's clock is 38 days ahead,/);
	});

	it("reads a code from a scanned link or from what Door Staff typed", () => {
		const code = "ABCDEFGH234567ABCDEFGH2345";
		expect(readCode(`https://fitafricafest.com/t/${code}`)).toBe(code);
		expect(readCode(`https://staging.fitafricafest.com/t/${code.toLowerCase()}?x=1`)).toBe(code);
		expect(readCode("abcd · efgh")).toBe("ABCDEFGH");
		expect(readCode("ABCD EFG8")).toBe("ABCDEFGB");
		expect(readCode("0ld1 tick")).toBe("OLDITICK");
		expect(readCode("ABCD")).toBeNull();
		expect(readCode("https://example.com/")).toBeNull();
	});
});
