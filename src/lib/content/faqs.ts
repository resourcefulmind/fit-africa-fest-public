import { changed, type ContentChange, type Direction, move, NEXT_POSITION, text } from "./ordered";

/** One FAQ entry. Home shows the first five; the FAQ page shows them all. */
export interface Faq {
	id: number;
	question: string;
	answer: string;
}

export interface FaqInput {
	question: string | null;
	answer: string | null;
}

export const FAQ_LIMITS = { question: 200, answer: 2000 } as const;

export const LIST_FAQS = "SELECT id, question, answer FROM faqs ORDER BY position, id";

export async function listFaqs(db: D1Database): Promise<Faq[]> {
	return (await db.prepare(LIST_FAQS).all<Faq>()).results;
}

function validate(input: FaqInput) {
	const question = text(input.question, "question", FAQ_LIMITS.question);
	if (!question.ok) return question;
	const answer = text(input.answer, "answer", FAQ_LIMITS.answer);
	if (!answer.ok) return answer;
	return { ok: true as const, question: question.value!, answer: answer.value! };
}

export async function addFaq(db: D1Database, input: FaqInput, now: number): Promise<ContentChange> {
	const valid = validate(input);
	if (!valid.ok) return valid;
	const row = await db
		.prepare(
			`INSERT INTO faqs (question, answer, position, created_at, updated_at)
			 SELECT ?1, ?2, ${NEXT_POSITION("faqs")}, ?3, ?3 RETURNING id`,
		)
		.bind(valid.question, valid.answer, now)
		.first<{ id: number }>();
	return { ok: true, id: row!.id };
}

export async function updateFaq(db: D1Database, id: number, input: FaqInput, now: number): Promise<ContentChange> {
	const valid = validate(input);
	if (!valid.ok) return valid;
	const result = await db
		.prepare("UPDATE faqs SET question = ?1, answer = ?2, updated_at = ?3 WHERE id = ?4")
		.bind(valid.question, valid.answer, now, id)
		.run();
	return changed(result, id);
}

export async function removeFaq(db: D1Database, id: number): Promise<ContentChange> {
	return changed(await db.prepare("DELETE FROM faqs WHERE id = ?1").bind(id).run(), id);
}

export const moveFaq = (db: D1Database, id: number, direction: Direction) => move(db, "faqs", id, direction);
