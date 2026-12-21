import { TICKET_MAILING_LIST_SQL } from "../admin/guest-list";
import { firstName } from "../sales/whatsapp";
import { UPGRADED_TICKET_SQL } from "../sweat/passes";

/**
 * Who gets which Thank-you Email (docs/specs/thank-you-emails.md): one per
 * email address, A if anyone there Arrived at The Sweat, B if only at The
 * Rave, C if nobody did.
 */
export type ThankYouVersion = "A" | "B" | "C";

/** Whose wording the email takes: an adult's, a parent's for children, or a Ticket holder's (no sign-up time). */
export type ThankYouAudience = "adult" | "child" | "ticket";

export interface ThankYouRecipient {
	email: string;
	version: ThankYouVersion;
	audience: ThankYouAudience;
	/** Who the email greets: an adult's first name (or the name on a child's pass alone at its address), or the children's first names ("Tobi and Ada"). */
	name: string;
	/** First names of children at the address who Arrived at The Sweat, for an adult's Email A. */
	children: string[];
	/** Email A only: the person it greets also Arrived at The Rave. */
	alsoRave: boolean;
	/** The Gate Time told in the email: The Sweat's for A, The Rave's for B; null for C. */
	gateAt: number | null;
	/** Email A only: the Place in the Morning Line of that Check-in. */
	morningPlace: number | null;
	/** When the named Sweat Pass was made; null when the email names a Ticket holder. */
	signedUpAt: number | null;
	mailingList: boolean;
}

interface Holder {
	email: string;
	name: string;
	/** 0 a Sweat Pass, 1 a Guest, 2 a Plus-One: the order a shared address takes its greeting from. */
	greetOrder: number;
	minor: number;
	signedUpAt: number | null;
	mailingList: number;
	morningAt: number | null;
	morningPlace: number | null;
	nightAt: number | null;
}

const ADDRESS = (sql: string) => `LOWER(TRIM(${sql}))`;

// Every Holder with an address: paid Registrations' Tickets (a Guest's address
// falls back to the Registration's) and every Sweat Pass, upgraded ones too, so
// an Upgraded pass's Check-in to The Sweat still counts. Committee members' own
// addresses are left out: their Committee Guests would be greeted as "Ada's Guest 1".
const HOLDERS_SQL = `
WITH morning_line AS (
  SELECT code, scanned_at, ROW_NUMBER() OVER (ORDER BY scanned_at, code) AS morning_place FROM checkins WHERE part = 'sweat'
),
holders AS (
  SELECT ${ADDRESS("COALESCE(NULLIF(t.email, ''), CASE WHEN t.kind = 'guest' THEN r.guest_email END)")} AS email,
         t.name, t.code, NULL AS upgradedCode, CASE t.kind WHEN 'guest' THEN 1 ELSE 2 END AS greetOrder, 0 AS minor, NULL AS signedUpAt,
         ${TICKET_MAILING_LIST_SQL} AS mailingList
    FROM tickets t
    JOIN registrations r ON r.id = t.registration_id AND r.status = 'paid'
    LEFT JOIN squads q ON q.id = r.squad_id
  UNION ALL
  -- An Upgraded pass carries its Ticket's code, so the one person's night on the Ticket is theirs too.
  SELECT ${ADDRESS("sp.email")}, sp.name, sp.code,
         CASE WHEN sp.upgraded_registration_id IS NOT NULL THEN ${UPGRADED_TICKET_SQL} END,
         0, sp.for_minor, sp.created_at, sp.mailing_list FROM sweat_passes sp
)
SELECT h.email, h.name, h.greetOrder, h.minor, h.signedUpAt, h.mailingList,
       m.scanned_at AS morningAt, m.morning_place AS morningPlace,
       (SELECT MIN(c.scanned_at) FROM checkins c WHERE c.part = 'rave' AND c.code IN (h.code, h.upgradedCode)) AS nightAt
  FROM holders h
  LEFT JOIN morning_line m ON m.code = h.code
 WHERE h.email IS NOT NULL AND h.email <> ''
   AND h.email NOT IN (SELECT ${ADDRESS("member_email")} FROM committee_issues WHERE member_email IS NOT NULL)`;

/** Every address that gets a Thank-you Email, A first, then B, then C, each by address. */
export async function thankYouRecipients(db: D1Database): Promise<ThankYouRecipient[]> {
	const { results } = await db.prepare(HOLDERS_SQL).all<Holder>();
	const byAddress = new Map<string, Holder[]>();
	for (const holder of results) byAddress.set(holder.email, [...(byAddress.get(holder.email) ?? []), holder]);
	return [...byAddress.entries()]
		.map(([email, holders]) => recipientFor(email, holders))
		.sort((a, b) => a.version.localeCompare(b.version) || a.email.localeCompare(b.email));
}

function recipientFor(email: string, holders: Holder[]): ThankYouRecipient {
	const version: ThankYouVersion = holders.some((h) => h.morningAt !== null) ? "A" : holders.some((h) => h.nightAt !== null) ? "B" : "C";
	const arrivedAt = (h: Holder) => (version === "A" ? h.morningAt : version === "B" ? h.nightAt : null);
	const mailingList = holders.some((h) => h.mailingList === 1);
	const children = holders.filter((h) => h.minor === 1);
	const arrivedChildren = children.filter((h) => h.morningAt !== null).sort((a, b) => a.morningAt! - b.morningAt!);

	const adults = holders
		.filter((h) => h.minor === 0 && (version === "C" || arrivedAt(h) !== null))
		.sort(
			(a, b) =>
				a.greetOrder - b.greetOrder ||
				(arrivedAt(a) ?? a.signedUpAt ?? 0) - (arrivedAt(b) ?? b.signedUpAt ?? 0) ||
				a.name.localeCompare(b.name),
		);
	// A child's pass alone at its address is most often an adult who ticked the
	// box for a child (spec: Decisions > Shared addresses), so the email speaks
	// to the person it names, as it would to an adult.
	const loneChildPass = adults.length === 0 && holders.length === 1 ? holders[0] : undefined;
	const named = adults[0] ?? loneChildPass;
	if (named !== undefined) {
		return {
			email,
			version,
			audience: version === "C" && named.greetOrder > 0 ? "ticket" : "adult",
			name: greetingName(named.name),
			children: version === "A" && named !== loneChildPass ? arrivedChildren.map((h) => greetingName(h.name)) : [],
			alsoRave: version === "A" && named.nightAt !== null,
			gateAt: arrivedAt(named),
			morningPlace: version === "A" ? named.morningPlace : null,
			signedUpAt: named.signedUpAt,
			mailingList,
		};
	}

	// Two or more children's passes, or children who Arrived where no adult did:
	// the email goes to their parent or guardian.
	const told = version === "A" ? arrivedChildren : children;
	const first = told[0]!;
	return {
		email,
		version,
		audience: "child",
		name: joinNames(told.map((h) => greetingName(h.name))),
		children: [],
		// Children never enter The Rave: the Door refuses a Sweat Pass there.
		alsoRave: false,
		gateAt: arrivedAt(first),
		morningPlace: version === "A" ? first.morningPlace : null,
		signedUpAt: Math.min(...told.map((h) => h.signedUpAt ?? Number.POSITIVE_INFINITY)),
		mailingList,
	};
}

/** "Tobi", "Tobi and Ada", "Tobi, Ada and Kemi". */
export function joinNames(names: string[]): string {
	return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Emoji and the marks that build them: skin tones, flags, keycaps, joiners, variation selectors and tags. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{20E3}\u{FE0F}\u{200D}\u{E0020}-\u{E007F}]/gu;

/**
 * The first name a Thank-you Email greets. Emoji are dropped (a name of only
 * emoji is greeted as typed). If the first word is typed all in lower case, or
 * all in capitals with four letters or more, each part of it (split at a hyphen
 * or an apostrophe) gets a capital first letter and the rest in lower case:
 * "ADE-OLA" becomes "Ade-Ola", "MAMA'S" becomes "Mama's". Shorter
 * capitals are kept, because in the guest list they are initials (IK, AY, ATL),
 * and so is any other spelling (BigMaN, Tèmi).
 */
function greetingName(name: string): string {
	const word = firstName(name.replace(EMOJI, " ").trim() || name);
	const allCaps = word === word.toUpperCase() && word.length >= 4;
	const allLower = word === word.toLowerCase();
	if (!allCaps && !allLower) return word;
	const lower = word.toLowerCase();
	return lower.charAt(0).toUpperCase() + lower.slice(1).replace(/([-'’])(\p{L})(?=\p{L})/gu, (_, mark: string, letter: string) => mark + letter.toUpperCase());
}
