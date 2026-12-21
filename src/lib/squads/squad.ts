import { readRegistration } from "../online/hold";
import { readPlusOne, type PlusOne, type PlusOneInput } from "../sales/plus-one";

/** The Squad form as typed (docs/specs/squads.md): the Squad's name, the Squad Lead, and the other four. */
export interface SquadInput {
	squadName: string;
	/** As on Register: name, phone and email required; the Mailing List box covers the Lead only. */
	lead: { name: string; phone: string; email: string; mailingList: boolean };
	/** Exactly four, in form order: name and phone required, email optional (empty when none). */
	members: PlusOneInput[];
}

/** Members 2 to 5 on the form; the Lead is member 1. */
export type MemberNumber = 2 | 3 | 4 | 5;
export type SquadField =
	| "squadName"
	| "name"
	| "phone"
	| "email"
	| `member${MemberNumber}Name`
	| `member${MemberNumber}Phone`
	| `member${MemberNumber}Email`;

/** A Squad ready to store. */
export interface Squad {
	squadName: string;
	/** What names are compared by: `squadName` lower-cased in JS, which folds every letter, not only A to Z. */
	nameKey: string;
	lead: { name: string; phone: string; email: string; mailingList: boolean };
	members: PlusOne[];
}

export const SQUAD_SIZE = 5;
export const SQUAD_NAME_MAX = 30;

/**
 * The key two Squad names are compared by: the same letters in any case, and
 * in either of Unicode's ways of writing a letter with its marks (NFC), so
 * "Ọ̀ṣun" typed on two phones is one name. SQLite's lower() folds only A to Z.
 */
export function squadNameKey(name: string): string {
	return name.normalize("NFC").toLowerCase();
}

/**
 * A Squad name as typed, cleaned (trimmed, in NFC) with its key, or null
 * unless it is 1 to 30 letters. Used by the Squad form and by an Admin's Rename.
 */
export function readSquadName(typed: string): { squadName: string; nameKey: string } | null {
	const squadName = typed.trim().normalize("NFC");
	// Letters, not UTF-16 units, as SQLite's length() counts them in the CHECK.
	const letters = [...squadName].length;
	if (letters < 1 || letters > SQUAD_NAME_MAX) return null;
	return { squadName, nameKey: squadNameKey(squadName) };
}

/**
 * Cleans and checks the Squad form: the Squad ready to store, or the fields
 * to fix, in form order. The same phone may appear more than once (a Lead may
 * keep a phoneless friend's Ticket). `/squad` runs it before Turnstile, so a
 * typo does not spend the token; `createSquadHold` runs it again before writing.
 */
export function readSquad(input: SquadInput): { ok: true } & Squad | { ok: false; fields: SquadField[] } {
	if (input.members.length !== SQUAD_SIZE - 1) throw new Error(`readSquad: a Squad has ${SQUAD_SIZE - 1} members besides the Lead`);
	const name = readSquadName(input.squadName);
	const fields: SquadField[] = [];
	if (name === null) fields.push("squadName");

	const lead = readRegistration({ ...input.lead, plusOne: null });
	if (!lead.ok) fields.push(...(lead.fields as SquadField[]));

	const members: PlusOne[] = [];
	input.members.forEach((member, index) => {
		const number = (index + 2) as MemberNumber;
		const read = readPlusOne(member);
		if (read.ok) members.push(read.plusOne);
		else
			fields.push(
				...read.fields.map((field): SquadField => {
					if (field === "plusOneName") return `member${number}Name`;
					if (field === "plusOnePhone") return `member${number}Phone`;
					return `member${number}Email`;
				}),
			);
	});

	if (fields.length > 0 || !lead.ok || name === null) return { ok: false, fields };
	return {
		ok: true,
		...name,
		lead: { name: lead.name, phone: lead.phone, email: lead.email, mailingList: input.lead.mailingList },
		members,
	};
}

/**
 * True, as SQL, when no Squad other than `exceptSquad` has the name key `key`
 * and a member who is paid or still inside their 30 minutes, so a name frees
 * when its Hold expires unpaid. `key` is `squadNameKey` of the name, bound as
 * a parameter; `now` and `exceptSquad` are SQL expressions (`NULL` for none).
 * Embed it in the statement that writes the name, never in a read before it.
 */
export function squadNameFreeSql(key: string, now: string, exceptSquad = "NULL"): string {
	return `NOT EXISTS (SELECT 1 FROM squads q JOIN registrations m ON m.squad_id = q.id
	                     WHERE q.name_key = ${key} AND q.id IS NOT ${exceptSquad}
	                       AND (m.status = 'paid' OR (m.status = 'held' AND m.hold_expires_at > ${now})))`;
}
