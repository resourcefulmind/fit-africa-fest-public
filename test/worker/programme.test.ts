import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addProgrammeItem, firstStartAt, listProgramme, moveProgrammeItem, partOfDay, removeProgrammeItem, updateProgrammeItem } from "../../src/lib/content/programme";

const NOW = Date.parse("2026-10-20T10:00:00+01:00");
const blank = { title: "", description: "", label: "", startTime: "", endTime: "" };

beforeEach(async () => {
	await env.DB.exec("DELETE FROM programme_items");
});

describe("Programme items", () => {
	it("stores a time typed by an Admin as Lagos time on 5 December", async () => {
		await addProgrammeItem(env.DB, { ...blank, title: "Sample warm-up", startTime: "07:00", endTime: "08:30" }, NOW);

		expect(await listProgramme(env.DB)).toMatchObject([
			{
				title: "Sample warm-up",
				startsAt: Date.parse("2026-12-05T07:00:00+01:00"),
				endsAt: Date.parse("2026-12-05T08:30:00+01:00"),
				description: null,
				label: null,
			},
		]);
	});

	it("keeps an item with no time yet, under a label such as Morning", async () => {
		await addProgrammeItem(env.DB, { ...blank, title: "Sample session", label: "Morning", description: "Every level." }, NOW);

		expect(await listProgramme(env.DB)).toMatchObject([{ title: "Sample session", label: "Morning", description: "Every level.", startsAt: null, endsAt: null }]);
	});

	it("refuses a missing title, a malformed time, an end without a start, or an end at the start", async () => {
		expect(await addProgrammeItem(env.DB, { ...blank, startTime: "07:00" }, NOW)).toEqual({ ok: false, reason: "invalid", field: "title" });
		expect(await addProgrammeItem(env.DB, { ...blank, title: "X", startTime: "7am" }, NOW)).toEqual({ ok: false, reason: "invalid", field: "startTime" });
		expect(await addProgrammeItem(env.DB, { ...blank, title: "X", endTime: "09:00" }, NOW)).toEqual({ ok: false, reason: "invalid", field: "endTime" });
		expect(await addProgrammeItem(env.DB, { ...blank, title: "X", startTime: "09:00", endTime: "09:00" }, NOW)).toEqual({ ok: false, reason: "invalid", field: "endTime" });

		expect(await listProgramme(env.DB)).toEqual([]);
	});

	it("reads an end earlier than the start as the next morning, so the night can run past midnight", async () => {
		await addProgrammeItem(env.DB, { ...blank, title: "After party", startTime: "20:00", endTime: "04:00" }, NOW);

		expect(await listProgramme(env.DB)).toMatchObject([
			{ title: "After party", startsAt: Date.parse("2026-12-05T20:00:00+01:00"), endsAt: Date.parse("2026-12-06T04:00:00+01:00") },
		]);
	});

	it("gives the countdown the earliest start, or null while no item has a time", async () => {
		expect(await firstStartAt(env.DB)).toBeNull();
		await addProgrammeItem(env.DB, { ...blank, title: "No time yet", label: "Evening" }, NOW);
		expect(await firstStartAt(env.DB)).toBeNull();

		await addProgrammeItem(env.DB, { ...blank, title: "Later", startTime: "18:00" }, NOW);
		await addProgrammeItem(env.DB, { ...blank, title: "Earlier", startTime: "06:30" }, NOW);

		expect(await firstStartAt(env.DB)).toBe(Date.parse("2026-12-05T06:30:00+01:00"));
	});

	it("edits, moves and removes an item", async () => {
		const a = await addProgrammeItem(env.DB, { ...blank, title: "A" }, NOW);
		const b = await addProgrammeItem(env.DB, { ...blank, title: "B" }, NOW);
		if (!a.ok || !b.ok) throw new Error("add failed");

		expect(await updateProgrammeItem(env.DB, a.id, { ...blank, title: "A2", startTime: "10:00" }, NOW)).toEqual({ ok: true, id: a.id });
		await moveProgrammeItem(env.DB, b.id, "up");
		expect((await listProgramme(env.DB)).map((item) => item.title)).toEqual(["B", "A2"]);

		expect(await removeProgrammeItem(env.DB, b.id)).toEqual({ ok: true, id: b.id });
		expect((await listProgramme(env.DB)).map((item) => item.title)).toEqual(["A2"]);
	});
});

describe("partOfDay", () => {
	// 5 December 2026 in Lagos (UTC+1).
	const lagos = (hour: number, minute = 0) => Date.UTC(2026, 11, 5, hour - 1, minute);

	it("puts an item starting before 5pm Lagos time in By day, and from 5pm in By night", () => {
		expect(partOfDay({ startsAt: lagos(6), label: null, title: "Check-in & Accreditation" })).toBe("day");
		expect(partOfDay({ startsAt: lagos(16, 59), label: null, title: "Cool-down" })).toBe("day");
		expect(partOfDay({ startsAt: lagos(17), label: null, title: "Doors" })).toBe("night");
		expect(partOfDay({ startsAt: lagos(20), label: null, title: "After Party" })).toBe("night");
	});

	it("reads an untimed item's label or title, and counts anything else as the day", () => {
		expect(partOfDay({ startsAt: null, label: "Evening (TBC)", title: "Poolside party" })).toBe("night");
		expect(partOfDay({ startsAt: null, label: null, title: "After Party" })).toBe("night");
		expect(partOfDay({ startsAt: null, label: "Morning (TBC)", title: "Group workouts" })).toBe("day");
		expect(partOfDay({ startsAt: null, label: null, title: "Medical & Vitals Check" })).toBe("day");
	});
});
