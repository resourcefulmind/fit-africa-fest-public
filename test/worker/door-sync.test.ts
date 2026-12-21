import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cancelRegistration } from "../../src/lib/admin/cancel";
import { adminDashboard } from "../../src/lib/admin/dashboard";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { claimCheckIn, doorConflicts, knownCheckIns, syncCheckIns } from "../../src/lib/door/checkins";
import { readCheckIn, searchEntries, type DoorEntry } from "../../src/lib/door/rules";
import { recordAssistedSale } from "../../src/lib/sales/assisted-sale";
import { createSweatPass } from "../../src/lib/sweat/passes";

const NOW = Date.parse("2026-11-03T14:00:00+01:00");
const at = (lagos: string) => Date.parse(`2026-12-05T${lagos}:00+01:00`);
const PHONE_A = "door-phone-a-0001";
const PHONE_B = "door-phone-b-0002";
let n = 0;

async function staff(role: "admin" | "rep" | "door", name = `Door ${role} ${n}`) {
	const email = `sync-${role}-${++n}@example.test`;
	await addStaff(env.DB, { email, name, role }, NOW);
	return (await findActiveStaff(env.DB, email))!;
}

async function sale(name: string) {
	const rep = await staff("rep");
	const result = await recordAssistedSale(
		env.DB,
		{ saleId: crypto.randomUUID(), repId: rep.id, name, phone: `0803 700 ${String(++n).padStart(4, "0")}`, email: "", payment: "cash", note: "", mailingList: false },
		NOW,
	);
	if (!result.ok) throw new Error("setup: sale");
	return result;
}

async function pass(name: string) {
	const result = await createSweatPass(env.DB, { name, phone: `0803 701 ${String(++n).padStart(4, "0")}`, email: `sync-${n}@example.test`, forMinor: false, mailingList: false }, NOW);
	if (!result.ok) throw new Error("setup: pass");
	return result.code;
}

const counts = async () => (await adminDashboard(env.DB, NOW)).checkIns;

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM checkin_conflicts"), env.DB.prepare("DELETE FROM checkins"), env.DB.prepare("DELETE FROM outbox"), env.DB.prepare("DELETE FROM sweat_passes")]);
});

describe("claiming a Check-in with signal", () => {
	it("admits a Ticket once, and refuses it on a second phone with the first time, logging no conflict", async () => {
		const { ticketCode } = await sale("Ada Claim");
		const bola = await staff("door", "Bola");
		const tunde = await staff("door", "Tunde");

		const first = await claimCheckIn(env.DB, bola, PHONE_A, { part: "sweat", code: ticketCode, at: at("06:40") }, NOW);
		expect(first).toMatchObject({ at: at("06:40"), mine: true, entry: { code: ticketCode, name: "Ada Claim", status: "ok" } });

		const second = await claimCheckIn(env.DB, tunde, PHONE_B, { part: "sweat", code: ticketCode, at: at("06:52") }, NOW);
		expect(second).toMatchObject({ at: at("06:40"), mine: false });
		expect(await counts()).toEqual({ sweat: 1, rave: 0, conflicts: 0 });

		// The Rave is its own Check-in.
		expect(await claimCheckIn(env.DB, tunde, PHONE_B, { part: "rave", code: ticketCode, at: at("21:00") }, NOW)).toMatchObject({ mine: true });
	});

	it("refuses a Ticket cancelled since the phone's list came down, and a Sweat Pass at The Rave, recording neither", async () => {
		const sold = await sale("Ada Cancelled");
		await cancelRegistration(env.DB, sold.registrationId, { note: "Asked on WhatsApp", confirmed: true }, await staff("admin"), NOW);
		const code = await pass("Bisi Pass");
		const bola = await staff("door");

		expect(await claimCheckIn(env.DB, bola, PHONE_A, { part: "sweat", code: sold.ticketCode, at: at("06:40") }, NOW)).toMatchObject({ at: null, mine: false, entry: { status: "cancelled" } });
		expect(await claimCheckIn(env.DB, bola, PHONE_A, { part: "rave", code, at: at("21:00") }, NOW)).toMatchObject({ at: null, mine: false, entry: { kind: "sweat" } });
		expect(await knownCheckIns(env.DB)).toEqual([]);
	});
});

describe("syncing Check-ins made with no signal", () => {
	it("keeps the earliest per code and half of the day, logs the other phone's once, and changes nothing when sent again", async () => {
		const { ticketCode } = await sale("Ada Screenshot");
		const bola = await staff("door", "Bola");
		const tunde = await staff("door", "Tunde");
		const later = { part: "rave" as const, code: ticketCode, at: at("21:30") };
		const earlier = { part: "rave" as const, code: ticketCode, at: at("21:05") };

		// The later phone gets signal first.
		await syncCheckIns(env.DB, tunde, PHONE_B, [later], NOW);
		await syncCheckIns(env.DB, bola, PHONE_A, [earlier], NOW);
		await syncCheckIns(env.DB, bola, PHONE_A, [earlier], NOW);
		await syncCheckIns(env.DB, tunde, PHONE_B, [later], NOW);

		expect(await knownCheckIns(env.DB)).toEqual([{ part: "rave", code: ticketCode, at: at("21:05"), device: PHONE_A }]);
		expect(await doorConflicts(env.DB)).toEqual([
			{ name: "Ada Screenshot", kind: "guest", part: "rave", kept: { at: at("21:05"), staff: "Bola" }, other: { at: at("21:30"), staff: "Tunde" } },
		]);
		expect(await counts()).toEqual({ sweat: 0, rave: 1, conflicts: 1 });
	});

	it("takes many at once, and skips a code that is no one's and a Sweat Pass at The Rave", async () => {
		const tickets = await Promise.all(["Ada", "Bisi", "Chidi"].map((name) => sale(`${name} Batch`)));
		const code = await pass("Dayo Pass");
		const bola = await staff("door");
		await syncCheckIns(
			env.DB,
			bola,
			PHONE_A,
			[
				...tickets.map((t, i) => ({ part: "sweat" as const, code: t.ticketCode, at: at("06:30") + i })),
				{ part: "sweat", code, at: at("06:45") },
				{ part: "rave", code, at: at("21:00") },
				{ part: "sweat", code: "A".repeat(26), at: at("06:50") },
			],
			NOW,
		);
		expect(await counts()).toEqual({ sweat: 4, rave: 0, conflicts: 0 });
	});
});

describe("what a Door phone sends", () => {
	it("reads only a Check-in a Door phone could have made", () => {
		const code = "ABCDEFGH234567ABCDEFGH2345";
		expect(readCheckIn({ part: "sweat", code, at: 1 })).toEqual({ part: "sweat", code, at: 1 });
		expect(readCheckIn({ part: "brunch", code, at: 1 })).toBeNull();
		expect(readCheckIn({ part: "rave", code: code.toLowerCase(), at: 1 })).toBeNull();
		expect(readCheckIn({ part: "rave", code, at: "1" })).toBeNull();
		expect(readCheckIn(null)).toBeNull();
	});
});

describe("searching the Door list", () => {
	const person = (name: string, last4: string | null, kind: DoorEntry["kind"] = "guest"): DoorEntry => ({ code: name, name, kind, last4, minor: false, status: "ok" });
	const list = [person("Ada Okafor", "1234"), person("Bisi Adams", "5678"), person("Tunde Bakare", null, "plus_one"), person("Adébáyọ̀ Ojo", "1234"), person("Kadara Eze", "9999")];
	const names = (q: string) => searchEntries(list, q).map((e) => e.name);

	it("finds a name by the start of any word, accents aside, names starting with it first", () => {
		expect(names("ada")).toEqual(["Ada Okafor", "Bisi Adams"]);
		expect(names("adebayo")).toEqual(["Adébáyọ̀ Ojo"]);
		expect(names("ada ok")).toEqual(["Ada Okafor"]);
		expect(names("dara")).toEqual([]);
		expect(names("a")).toEqual([]);
	});

	it("finds the last 4 digits of a phone exactly, and stops at 8 people", () => {
		expect(names("1234")).toEqual(["Ada Okafor", "Adébáyọ̀ Ojo"]);
		expect(names("123")).toEqual([]);
		const many = Array.from({ length: 12 }, (_, i) => person(`Ada ${String(i).padStart(2, "0")}`, "0000"));
		expect(searchEntries(many, "ada")).toHaveLength(8);
	});
});
