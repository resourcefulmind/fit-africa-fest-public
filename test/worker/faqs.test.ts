import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { addFaq, listFaqs, moveFaq, removeFaq, updateFaq } from "../../src/lib/content/faqs";

const NOW = Date.parse("2026-10-20T10:00:00+01:00");

beforeEach(async () => {
	await env.DB.exec("DELETE FROM faqs");
});

const questions = async () => (await listFaqs(env.DB)).map((faq) => faq.question);

describe("FAQ entries", () => {
	it("lists entries in the order an Admin added them", async () => {
		await addFaq(env.DB, { question: "Is parking free?", answer: "Sample answer one." }, NOW);
		await addFaq(env.DB, { question: "Can I bring a towel?", answer: "Sample answer two." }, NOW);

		expect(await listFaqs(env.DB)).toMatchObject([
			{ question: "Is parking free?", answer: "Sample answer one." },
			{ question: "Can I bring a towel?", answer: "Sample answer two." },
		]);
	});

	it("refuses a blank or overlong question or answer and stores nothing", async () => {
		expect(await addFaq(env.DB, { question: "  ", answer: "x" }, NOW)).toEqual({ ok: false, reason: "invalid", field: "question" });
		expect(await addFaq(env.DB, { question: "Q?", answer: "" }, NOW)).toEqual({ ok: false, reason: "invalid", field: "answer" });
		expect(await addFaq(env.DB, { question: "Q".repeat(201), answer: "x" }, NOW)).toMatchObject({ ok: false, field: "question" });
		expect(await addFaq(env.DB, { question: "Q?", answer: "a".repeat(2001) }, NOW)).toMatchObject({ ok: false, field: "answer" });

		expect(await listFaqs(env.DB)).toEqual([]);
	});

	it("trims what the Admin typed", async () => {
		await addFaq(env.DB, { question: "  Is there food?  ", answer: "\n Sample answer. \n" }, NOW);

		expect(await listFaqs(env.DB)).toMatchObject([{ question: "Is there food?", answer: "Sample answer." }]);
	});

	it("edits and removes an entry", async () => {
		const first = await addFaq(env.DB, { question: "Old question?", answer: "Old." }, NOW);
		await addFaq(env.DB, { question: "Keep me?", answer: "Yes." }, NOW);
		if (!first.ok) throw new Error("add failed");

		expect(await updateFaq(env.DB, first.id, { question: "New question?", answer: "New." }, NOW)).toEqual({ ok: true, id: first.id });
		expect(await questions()).toEqual(["New question?", "Keep me?"]);

		expect(await removeFaq(env.DB, first.id)).toEqual({ ok: true, id: first.id });
		expect(await questions()).toEqual(["Keep me?"]);
		expect(await removeFaq(env.DB, first.id)).toEqual({ ok: false, reason: "not-found" });
		expect(await updateFaq(env.DB, first.id, { question: "Q?", answer: "A." }, NOW)).toEqual({ ok: false, reason: "not-found" });
	});

	it("moves an entry up or down, so the Admin chooses which five Home shows", async () => {
		const ids: number[] = [];
		for (const question of ["A?", "B?", "C?"]) {
			const added = await addFaq(env.DB, { question, answer: "x" }, NOW);
			if (added.ok) ids.push(added.id);
		}

		await moveFaq(env.DB, ids[2], "up");
		expect(await questions()).toEqual(["A?", "C?", "B?"]);
		await moveFaq(env.DB, ids[0], "down");
		expect(await questions()).toEqual(["C?", "A?", "B?"]);
		// Already at the edge: nothing changes.
		await moveFaq(env.DB, ids[2], "up");
		await moveFaq(env.DB, ids[1], "down");
		expect(await questions()).toEqual(["C?", "A?", "B?"]);
	});
});
