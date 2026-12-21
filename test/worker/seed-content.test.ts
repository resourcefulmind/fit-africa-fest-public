import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import seedSql from "../../scripts/seed-content.sql?raw";
import { FAQ_LIMITS, listFaqs } from "../../src/lib/content/faqs";
import { listProgramme, PROGRAMME_LIMITS } from "../../src/lib/content/programme";

// This file owns its D1 (storage is isolated per test file).

/** Runs the seed the way `wrangler d1 execute --file` does: every statement, in order. */
async function seed() {
	const statements = seedSql
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("--"))
		.join("\n")
		.split(/;\s*$/m)
		.map((s) => s.trim())
		.filter(Boolean);
	expect(statements.length).toBe(2);
	await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
}

beforeEach(async () => {
	await env.DB.batch([env.DB.prepare("DELETE FROM faqs"), env.DB.prepare("DELETE FROM programme_items")]);
});

describe("the starter content", () => {
	it("fills an empty FAQ and Programme with entries the Admin forms would accept, and untimed Programme items", async () => {
		await seed();

		const faqs = await listFaqs(env.DB);
		expect(faqs.length).toBe(11);
		expect(faqs[0].question).toBe("When and where is Fit Africa Fest?");
		for (const faq of faqs) {
			expect(faq.question.length).toBeLessThanOrEqual(FAQ_LIMITS.question);
			expect(faq.answer.length).toBeLessThanOrEqual(FAQ_LIMITS.answer);
			expect(faq.answer).not.toMatch(/—/);
		}

		const programme = await listProgramme(env.DB);
		expect(programme.map((p) => [p.title, p.label, p.startsAt])).toEqual([
			["Check-in", "Morning (TBC)", null],
			["Group workouts", "Morning (TBC)", null],
			["Rave", "Evening (TBC)", null],
		]);
		for (const item of programme) expect(item.label!.length).toBeLessThanOrEqual(PROGRAMME_LIMITS.label);
	});

	it("changes nothing when run again, or once Admins have their own entries", async () => {
		await seed();
		await env.DB.prepare("DELETE FROM faqs WHERE position > 1").run();
		await env.DB.prepare("UPDATE programme_items SET title = 'Edited' WHERE position = 1").run();

		await seed();

		expect((await listFaqs(env.DB)).length).toBe(1);
		expect((await listProgramme(env.DB)).map((p) => p.title)).toEqual(["Edited", "Group workouts", "Rave"]);
	});
});
