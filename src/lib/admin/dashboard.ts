import { lagosDay, formatLagosTime } from "../event";
import { repBalancesStatement, toRepBalances, type RepBalance, type RepBalanceRow } from "../handovers";
import { lagosLongDate, lagosTime, lagosWeekday, parseLagosDateTime } from "../lagos-time";
import { naira } from "../money";
import { withPaystackFee } from "../online/fee";
import { refundsDueStatement, toRefundsDue, type RefundDue, type RefundDueRow } from "../online/refunds";
import { ONLINE_TAKINGS_SQL, takingsFrom, type OnlineTakings } from "../online/takings";
import { failedTicketEmailsStatement, MAX_ATTEMPTS, type FailedTicketEmail } from "../outbox/email";
import { NOT_HANDLED_SQL } from "../partners/enquiries";
import { availabilityFrom, roomsTakenSql, type RoomAvailability } from "../rooms/rooms";
import { CHECKIN_COUNTS_SQL, type CheckInCounts } from "../door/checkins";
import { SWEAT_PASS_COUNTS_SQL } from "../sweat/passes";
import type { AuditSubject } from "../audit";
import { EXPECTED_SQL, type ExpectedCounts } from "./people";

/**
 * Everything the Admin home (`/admin`) shows, read from D1 in one
 * `db.batch` (one round trip) at instant `now`. Each figure reuses the rule
 * the rest of the app already applies: Places as `placesTakenSql`, Online
 * Takings as `ONLINE_TAKINGS_SQL` and `takingsFrom`, balances as
 * `repBalances`, refunds as `refundsDue`, rooms as `roomAvailability`.
 */
export interface AdminDashboard {
	now: number;
	places: Places;
	/** The Ticket price now, for how many more online payments fit under the limit. */
	priceKobo: number;
	takings: OnlineTakings;
	/** What Reps collected for paid Assisted Sales, rooms sold later included. */
	assistedKobo: number;
	/** Most owed first, as on Handovers. */
	reps: RepBalance[];
	/** What Reps still hold in all. */
	withRepsKobo: number;
	/** Payments still to refund, oldest first. */
	refunds: RefundDue[];
	enquiries: NewEnquiries;
	failedEmails: FailedTicketEmail[];
	rooms: Rooms;
	/** Free Sweat Passes (#43), which take no Place: how many, and how many became Tickets. */
	sweatPasses: { passes: number; upgraded: number };
	/** The Holders Expected at the Morning Workout: Ticket holders and Free Workout Pass holders who have not upgraded. */
	expected: ExpectedCounts;
	/** Check-ins on the day, per half, and the conflicts an Admin should look at. */
	checkIns: CheckInCounts;
	activity: Activity[];
}

export interface Places {
	capacity: number;
	/** Paid Registrations: one Guest each. */
	guests: number;
	plusOnes: number;
	/** Guests plus Plus-Ones. */
	sold: number;
	/** Places in Holds that have not expired. */
	held: number;
	holdRegistrations: number;
	/** When the Hold that ends first ends; null with no live Hold. */
	holdEndsAt: number | null;
	free: number;
	online: { registrations: number; places: number };
	assisted: { registrations: number; places: number };
	/** Committee Guests (ADR 0008): free, so in no sales count, but each takes a Place. */
	committee: number;
}

export interface NewEnquiries {
	count: number;
	sponsors: number;
	vendors: number;
	others: number;
	latestAt: number | null;
}

export interface Rooms {
	availability: RoomAvailability;
	/** Rooms in the Room Block; 0 until set. */
	block: number;
	/** Paid Registrations with a room. */
	sold: number;
	/** Rooms in Holds that have not expired. */
	held: number;
	cutoffAt: number | null;
}

export interface Activity {
	id: number;
	at: number;
	action: string;
	subject: AuditSubject;
	subjectId: string;
	/** Null for the system (a webhook, a cron job). */
	actorName: string | null;
	detail: Record<string, unknown> | null;
	/** Who or what it was about, read now through a join (nothing personal is stored in the log for this). */
	subjectName: string | null;
	ticketKind: "guest" | "plus_one" | null;
	/** For a Ticket: the Guest whose Registration it is. */
	guestName: string | null;
	/** For a Registration: the Places it takes (Guest plus any Plus-One). */
	places: number | null;
}

type SalesRow = {
	capacity: number;
	priceKobo: number;
	guests: number;
	plusOnes: number;
	onlineRegistrations: number;
	onlinePlaces: number;
	assistedRegistrations: number;
	assistedPlaces: number;
	assistedKobo: number;
	committeeGuests: number;
	holdRegistrations: number;
	held: number;
	holdEndsAt: number | null;
};

type RoomsRow = { priceKobo: number | null; block: number | null; cutoffAt: number | null; taken: number; sold: number };
type ActivityRow = Omit<Activity, "detail"> & { detail: string | null };

/**
 * Audit entries newest first, with who or what each was about read now through
 * joins, for Recent activity and the Audit log. `before` (an entry id) pages back.
 */
export function activityStatement(db: D1Database, limit: number, before?: number): D1PreparedStatement {
	return db
		.prepare(
			`SELECT a.id, a.at, a.action, a.subject_type AS subject, a.subject_id AS subjectId, a.detail, s.name AS actorName,
			        CASE a.subject_type
			          WHEN 'registration' THEN (SELECT r.guest_name FROM registrations r WHERE r.id = a.subject_id)
			          WHEN 'ticket' THEN (SELECT t.name FROM tickets t WHERE t.id = a.subject_id)
			          WHEN 'handover' THEN (SELECT rep.name FROM handovers h JOIN staff rep ON rep.id = h.rep_id WHERE h.id = a.subject_id)
			          WHEN 'staff' THEN (SELECT st.name FROM staff st WHERE st.id = CAST(a.subject_id AS INTEGER))
			          WHEN 'enquiry' THEN (SELECT COALESCE(e.organisation, e.name) FROM partner_enquiries e WHERE e.id = CAST(a.subject_id AS INTEGER))
			          WHEN 'promoter' THEN (SELECT p.name FROM promoters p WHERE p.id = CAST(a.subject_id AS INTEGER))
			        END AS subjectName,
			        CASE WHEN a.subject_type = 'ticket' THEN (SELECT t.kind FROM tickets t WHERE t.id = a.subject_id) END AS ticketKind,
			        CASE WHEN a.subject_type = 'ticket' THEN
			          (SELECT r.guest_name FROM tickets t JOIN registrations r ON r.id = t.registration_id WHERE t.id = a.subject_id)
			        END AS guestName,
			        CASE WHEN a.subject_type = 'registration' THEN
			          (SELECT 1 + r.has_plus_one FROM registrations r WHERE r.id = a.subject_id)
			        END AS places
			   FROM audit_log a LEFT JOIN staff s ON s.id = a.actor_id
			  WHERE ?1 IS NULL OR a.id < ?1
			  ORDER BY a.id DESC
			  LIMIT ?2`,
		)
		.bind(before ?? null, limit);
}

/** Audit entries as Recent activity reads them, for the Audit log page. */
export async function listActivity(db: D1Database, { limit = 100, before }: { limit?: number; before?: number } = {}): Promise<Activity[]> {
	const { results } = await activityStatement(db, limit, before).all<ActivityRow>();
	return results.map(toActivity);
}

const toActivity = (row: ActivityRow): Activity => ({
	...row,
	detail: row.detail === null ? null : (JSON.parse(row.detail) as Record<string, unknown>),
});

export async function adminDashboard(db: D1Database, now: number): Promise<AdminDashboard> {
	const paid = "r.status = 'paid'";
	// An Assisted Sale is a sold Registration; Committee Guests are issued free (ADR 0008).
	const assisted = "r.channel = 'assisted' AND r.committee_issue_id IS NULL";
	const live = "(r.status = 'held' AND r.hold_expires_at > ?1)";
	const [sales, takings, reps, refunds, enquiries, failed, rooms, activity, sweat, door, holders] = await db.batch<unknown>([
		// Places and Assisted Sales money: one pass over registrations, with the same
		// rule as placesTakenSql (paid, or held while the Hold lasts).
		db
			.prepare(
				`SELECT s.capacity, s.price_kobo AS priceKobo,
				        COALESCE(SUM(${paid}), 0) AS guests,
				        COALESCE(SUM(CASE WHEN ${paid} THEN r.has_plus_one END), 0) AS plusOnes,
				        COALESCE(SUM(${paid} AND r.channel = 'online'), 0) AS onlineRegistrations,
				        COALESCE(SUM(CASE WHEN ${paid} AND r.channel = 'online' THEN 1 + r.has_plus_one END), 0) AS onlinePlaces,
				        COALESCE(SUM(${paid} AND ${assisted}), 0) AS assistedRegistrations,
				        COALESCE(SUM(CASE WHEN ${paid} AND ${assisted} THEN 1 + r.has_plus_one END), 0) AS assistedPlaces,
				        COALESCE(SUM(CASE WHEN ${paid} AND ${assisted} THEN r.amount_due END), 0) AS assistedKobo,
				        COALESCE(SUM(${paid} AND r.committee_issue_id IS NOT NULL), 0) AS committeeGuests,
				        COALESCE(SUM(${live}), 0) AS holdRegistrations,
				        COALESCE(SUM(CASE WHEN ${live} THEN 1 + r.has_plus_one END), 0) AS held,
				        MIN(CASE WHEN ${live} THEN r.hold_expires_at END) AS holdEndsAt
				   FROM settings s LEFT JOIN registrations r ON 1
				  WHERE s.id = 1`,
			)
			.bind(now),
		db.prepare(`SELECT ${ONLINE_TAKINGS_SQL} AS kobo`),
		repBalancesStatement(db),
		refundsDueStatement(db),
		db.prepare(
			`SELECT COUNT(*) AS count, COALESCE(SUM(kind = 'sponsor'), 0) AS sponsors,
			        COALESCE(SUM(kind = 'vendor'), 0) AS vendors, COALESCE(SUM(kind = 'other'), 0) AS others,
			        MAX(created_at) AS latestAt
			   FROM partner_enquiries WHERE ${NOT_HANDLED_SQL}`,
		),
		failedTicketEmailsStatement(db),
		db
			.prepare(
				`SELECT s.room_price_kobo AS priceKobo, s.room_block AS block, s.room_cutoff_at AS cutoffAt,
				        ${roomsTakenSql("?1")} AS taken,
				        (SELECT COUNT(*) FROM registrations WHERE has_room = 1 AND status = 'paid') AS sold
				   FROM settings s WHERE s.id = 1`,
			)
			.bind(now),
		activityStatement(db, 10),
		db.prepare(SWEAT_PASS_COUNTS_SQL),
		db.prepare(CHECKIN_COUNTS_SQL),
		db.prepare(EXPECTED_SQL),
	]);

	const s = (sales.results as SalesRow[])[0];
	const sold = s.guests + s.plusOnes;
	const balances = toRepBalances(reps as { results: RepBalanceRow[] });
	const room = (rooms.results as RoomsRow[])[0] ?? null;
	const roomsTaken = room?.taken ?? 0;
	const roomsSold = room?.sold ?? 0;

	return {
		now,
		priceKobo: s.priceKobo,
		places: {
			capacity: s.capacity,
			guests: s.guests,
			plusOnes: s.plusOnes,
			sold,
			held: s.held,
			holdRegistrations: s.holdRegistrations,
			holdEndsAt: s.holdEndsAt,
			free: Math.max(0, s.capacity - sold - s.held),
			online: { registrations: s.onlineRegistrations, places: s.onlinePlaces },
			assisted: { registrations: s.assistedRegistrations, places: s.assistedPlaces },
			committee: s.committeeGuests,
		},
		takings: takingsFrom((takings.results as { kobo: number }[])[0]?.kobo ?? 0),
		assistedKobo: s.assistedKobo,
		reps: balances,
		withRepsKobo: balances.reduce((sum, row) => sum + row.owedKobo, 0),
		refunds: toRefundsDue(refunds as { results: RefundDueRow[] }).filter((r) => r.refund === null),
		enquiries: (enquiries.results as NewEnquiries[])[0],
		failedEmails: failed.results as FailedTicketEmail[],
		rooms: {
			availability: availabilityFrom(room, now),
			block: room?.block ?? 0,
			sold: roomsSold,
			held: Math.max(0, roomsTaken - roomsSold),
			cutoffAt: room?.cutoffAt ?? null,
		},
		activity: (activity.results as ActivityRow[]).map(toActivity),
		sweatPasses: (sweat.results as { passes: number; upgraded: number }[])[0] ?? { passes: 0, upgraded: 0 },
		checkIns: (door.results as CheckInCounts[])[0] ?? { sweat: 0, rave: 0, conflicts: 0 },
		expected: (holders.results as ExpectedCounts[])[0] ?? { tickets: 0, passes: 0, ticketsArrivedSweat: 0, ticketsArrivedRave: 0, passesArrivedSweat: 0 },
	};
}

/** The Places panel's Sweat Pass line: "Sweat Passes: 312, 18 upgraded". */
export function sweatPassesLine({ passes, upgraded }: { passes: number; upgraded: number }): string {
	return upgraded > 0 ? `Free Workout Passes: ${passes}, ${upgraded} upgraded to a Ticket.` : `Free Workout Passes: ${passes}.`;
}

/** The Places panel's Morning Workout line: "Morning Workout expected: 311 (14 with a Ticket, 297 with a Free Workout Pass)." */
export function expectedLine({ tickets, passes }: ExpectedCounts): string {
	return `Morning Workout expected: ${tickets + passes} (${tickets} with a Ticket, ${passes} with a Free Workout Pass).`;
}

/**
 * Who has Arrived against who is Expected, per half of the day the Holder may
 * enter; nothing until anyone has Arrived, so the lines appear on the day.
 */
export function arrivedLines(c: ExpectedCounts): string[] {
	if (c.ticketsArrivedSweat + c.ticketsArrivedRave + c.passesArrivedSweat === 0) return [];
	return [
		`Arrived at the Morning Workout: ${c.ticketsArrivedSweat} of ${c.tickets} with a Ticket, ${c.passesArrivedSweat} of ${c.passes} with a Free Workout Pass.`,
		`Arrived at The Rave: ${c.ticketsArrivedRave} of ${c.tickets} with a Ticket.`,
	];
}

// ---------------------------------------------------------------------------
// Words. Pure, so the copy is tested without a database.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "A, B and C". */
export function listInWords(items: string[]): string {
	if (items.length <= 1) return items.join("");
	return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** When something happened, relative to `now` in Lagos: "today at 14:12", "yesterday at 09:30", "on Saturday at 18:03", "on 3 Nov at 14:00". */
export function whenInWords(at: number, now: number): string {
	const days = lagosDay(now) - lagosDay(at);
	const time = formatLagosTime(at);
	if (days === 0) return `today at ${time}`;
	if (days === 1) return `yesterday at ${time}`;
	if (days > 1 && days < 7) return `on ${lagosWeekday(at)} at ${time}`;
	return `on ${lagosTime(at).replace(",", " at")}`;
}

/** The short time a Recent activity row shows: "Today 14:12", "Yesterday 09:30", "Sat 18:03", "3 Nov, 14:00". */
export function activityTime(at: number, now: number): string {
	const days = lagosDay(now) - lagosDay(at);
	const time = formatLagosTime(at);
	if (days === 0) return `Today ${time}`;
	if (days === 1) return `Yesterday ${time}`;
	if (days > 1 && days < 7) return `${lagosWeekday(at).slice(0, 3)} ${time}`;
	return lagosTime(at);
}

/** The line under the heading: "Sunday 15 November 2026, 14:20 Lagos time. 20 days to Fit Africa Fest." */
export function headingLine(now: number, eventDayStart: number): string {
	const days = lagosDay(eventDayStart) - lagosDay(now);
	const countdown =
		days > 1
			? `${days} days to Fit Africa Fest.`
			: days === 1
				? "Fit Africa Fest is tomorrow."
				: days === 0
					? "Fit Africa Fest is today."
					: "Fit Africa Fest has taken place.";
	return `${lagosLongDate(now)}, ${formatLagosTime(now)} Lagos time. ${countdown}`;
}

const REFUND_REASONS: Record<RefundDue["reason"], string> = {
	late: "paid after the Hold ended and the Places had gone",
	cancelled: "cancelled because the Guest asked for their money back",
	room: "paid online for a room after the rooms had gone or closed",
	"paid-twice": "paid a second time for a Registration that already had its Tickets",
	"squad-share": "a Squad share, cancelled because the member asked for their money back",
};

/** The Needs action line for refunds: the oldest one, and how many more. */
export function refundsDetail(refunds: RefundDue[]): string {
	const [oldest] = refunds;
	const first = `${naira(oldest.amountKobo)} to ${oldest.guestName}, ${REFUND_REASONS[oldest.reason]}.`;
	return refunds.length === 1 ? first : `Oldest first: ${first} ${plural(refunds.length - 1, "more")} after that.`;
}

/** The Needs action line for new Partner enquiries: what kinds, and when the latest came in. */
export function enquiriesDetail(e: NewEnquiries, now: number): string {
	const kinds = listInWords(
		[
			e.sponsors > 0 ? `${e.sponsors} about sponsoring` : "",
			e.vendors > 0 ? `${e.vendors} about a stall` : "",
			e.others > 0 ? `${e.others} about something else` : "",
		].filter(Boolean),
	);
	return e.latestAt === null ? `${kinds}.` : `${kinds}; the latest came in ${whenInWords(e.latestAt, now)}.`;
}

/** The Needs action line for two or more Ticket emails that were not sent. */
export function failedEmailsDetail(count: number): string {
	return `${count} Ticket emails failed after ${MAX_ATTEMPTS} tries. Resend each from the Guest's Sale page, or send the Ticket on WhatsApp.`;
}

/** Under the first five failed Ticket emails' links, the ones left over: Guests does not list failures, so say where each is. */
export function moreFailedEmails(more: number): string {
	return `and ${more} more: find each one under Guests and open their Sale page.`;
}

/**
 * How much online checkout can still take before the Paystack limit, in
 * payments, not Tickets: one payment of the price, with Paystack's fee on
 * top, can carry a Plus-One too.
 */
export function takingsHeadroom(toLimitKobo: number, limitKobo: number, priceKobo: number): string {
	const charged = withPaystackFee(priceKobo);
	const payments = priceKobo > 0 ? Math.floor(toLimitKobo / charged) : 0;
	const left = `${naira(toLimitKobo)} left before ${naira(limitKobo)}`;
	return payments > 0
		? `${left}: room for about ${plural(payments, "more online payment")} of ${naira(charged)}.`
		: `${left}: not enough for another online payment of ${naira(charged)}, so online checkout has closed.`;
}

/** The line under the Places headline: "None held right now; 150 free." */
export function placesHeldLine(held: number, free: number): string {
	return `${held === 0 ? "None held right now" : `${held} more held right now`}; ${free} free.`;
}

/** The Needs action line for one Ticket email that was not sent. */
export function failedEmailDetail(f: FailedTicketEmail): string {
	return `${f.name}'s ${f.kind === "guest" ? "Guest" : "Plus-One"} Ticket to ${f.email}, not sent after ${plural(f.attempts, "try", "tries")}.`;
}

const ROLE_WORDS: Record<string, string> = { admin: "Admin", rep: "Rep", door: "Door Staff" };

const SETTING_WORDS: Record<string, string> = {
	price_kobo: "Ticket price",
	capacity: "Places",
	change_deadline_at: "Change Deadline",
	sales_open_at: "Online sales open",
	room_price_kobo: "Room price",
	room_block: "Room Block",
	room_cutoff_at: "Room Cut-off",
	enquiry_recipients: "Partner enquiry addresses",
	directions: "Directions on Stay",
	early_checkin: "Early check-in on Stay",
	whatsapp_help: "WhatsApp reply contact",
	socials: "Instagram and TikTok",
};

/** A logged Lagos `YYYY-MM-DDTHH:MM` as the rest of the screen writes dates: "Sunday 1 November at 00:00". */
function dateTimeInWords(value: string): string {
	const at = parseLagosDateTime(value);
	return at === null ? value.replace("T", " at ") : `${lagosLongDate(at, { year: false })} at ${value.slice(11, 16)}`;
}

/** A logged Lagos `YYYY-MM-DD` day in words: "Saturday 28 November". */
function dayInWords(value: string): string {
	const at = parseLagosDateTime(`${value}T12:00`);
	return at === null ? value : lagosLongDate(at, { year: false });
}

const SUBJECT_WORDS: Record<AuditSubject, string> = {
	registration: "A Registration no longer on record",
	ticket: "A Ticket no longer on record",
	handover: "A Handover",
	setting: "A setting",
	staff: "A staff member",
	enquiry: "A Partner enquiry",
	promoter: "A Promoter",
};

/**
 * Who or what a Recent activity row was about, with the amount when there is
 * one: "Kelechi Obi, ₦50,000", "Ada Nwosu, Plus-One of Dayo Ola", "Amaka
 * Okafor handed over ₦120,000", "Room Block, now 20".
 */
export function activityDetail(a: Activity): string {
	const d = a.detail ?? {};
	const amount = typeof d.amountKobo === "number" ? naira(d.amountKobo) : null;
	const name = a.subjectName ?? SUBJECT_WORDS[a.subject];
	const withAmount = (text: string) => (amount ? `${text}, ${amount}` : text);

	switch (a.subject) {
		case "registration": {
			if (a.action === "sale.recorded") {
				const extras = [d.plusOne ? "a Plus-One" : "", d.room ? "a room" : ""].filter(Boolean);
				const paid = d.payment === "transfer" ? "paid by transfer" : d.payment === "cash" ? "paid in cash" : "";
				return [extras.length > 0 ? `${name}, with ${listInWords(extras)}` : name, paid].filter(Boolean).join(", ");
			}
			if (a.action === "registration.hold_expired") {
				return a.places === null ? `${name}: Places released` : `${name}: ${plural(a.places, "Place")} released`;
			}
			if (a.action === "room.sold") {
				const paid = d.payment === "transfer" ? "paid by transfer" : d.payment === "cash" ? "paid in cash" : "";
				return [withAmount(name), paid].filter(Boolean).join(", ");
			}
			return withAmount(name);
		}
		case "ticket": {
			if (a.subjectName === null) return name;
			return a.ticketKind === "plus_one" && a.guestName ? `${name}, Plus-One of ${a.guestName}` : `${name}, Guest`;
		}
		case "handover":
			return a.subjectName && amount ? `${a.subjectName} handed over ${amount}` : withAmount(name);
		case "staff": {
			const role = typeof d.role === "string" ? ROLE_WORDS[d.role] : undefined;
			if (a.action === "staff.role_changed" && role) return `${name}, now ${role}`;
			if (a.action === "staff.added" && role) return `${name}, as ${role}`;
			return name;
		}
		case "setting": {
			const label = SETTING_WORDS[a.subjectId] ?? "A setting";
			if (typeof d.toKobo === "number") return `${label}, now ${naira(d.toKobo)}`;
			if (d.toKobo === null || d.to === null || d.lastDayTo === null) return `${label}, now not set`;
			if (typeof d.to === "number") return `${label}, now ${d.to}`;
			if (typeof d.to === "string") return `${label}, now ${dateTimeInWords(d.to)}`;
			if (typeof d.lastDayTo === "string") return `${label}, now ${dayInWords(d.lastDayTo)}`;
			return label;
		}
		case "enquiry":
			return name;
		case "promoter":
			return typeof d.code === "string" ? `${name}, code ${d.code}` : name;
	}
}
