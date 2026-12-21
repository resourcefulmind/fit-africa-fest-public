import { lagosOrdinalDay, spokenTime } from "../lagos-time";
import { joinNames, type ThankYouRecipient } from "../thank-you/recipients";
import { EMAIL_HEADER } from "./header";

/**
 * The Thank-you Email (docs/specs/thank-you-emails.md), in the words approved
 * in docs/distribution/thank-you-emails.md. Change the copy there first.
 */
export type ThankYouEmailFor = Omit<ThankYouRecipient, "email">;

export interface ThankYouEmail {
	subject: string;
	/** The inbox preview line, sent as a hidden first line of the HTML. */
	preview: string;
	html: string;
	text: string;
}

/** Check-ins to The Sweat on Saturday 5 December 2026 (production `checkins`, counted 7 December 2026). */
export const MORNING_CHECKINS = 207;

/** When the gate opened for The Sweat: the first Check-in, 7:20am Lagos. */
const GATE_OPENED = "7:20am";

/** Two more folders of photos and videos from other members of the media team, shown under the button. */
const MORE_FOLDERS_LINE = "There are more photos and videos from the day in these two folders too:";
const MORE_FOLDERS = [
	{ label: "Second folder", url: "https://drive.google.com/drive/folders/second-folder" },
	{ label: "Third folder", url: "https://drive.google.com/drive/folders/third-folder" },
];

type Block =
	| { kind: "p"; text: string }
	| { kind: "heading"; text: string }
	| { kind: "button"; label: string }
	| { kind: "folders" }
	| { kind: "close" };

const HOLIDAYS: Block[] = [
	{ kind: "heading", text: "Before December runs away" },
	{
		kind: "p",
		text: "Between year-end deadlines and owambe season, December can take more from you than it gives. So before it gets going, we wish you proper rest, good food with the people you love, and a merry Christmas if you celebrate it. We hope you walk into 2027 feeling strong.",
	},
];

const MAILING_LIST = "You are on the Mailing List, so you will hear from us when the next Fit Africa Fest is announced.";

export function thankYouEmail(to: ThankYouEmailFor, driveLink: string): ThankYouEmail {
	const { subject, preview, blocks } = to.version === "A" ? emailA(to) : to.version === "B" ? emailB(to) : emailC(to);
	const all: Block[] = [...blocks, ...(to.mailingList ? [{ kind: "p", text: MAILING_LIST } as const] : []), { kind: "close" }];
	return { subject, preview, text: asText(all, driveLink), html: asHtml(all, driveLink, preview) };
}

function emailA(to: ThankYouEmailFor) {
	const time = spokenTime(to.gateAt!);
	const child = to.audience === "child";
	const blocks: Block[] = [
		{ kind: "p", text: child ? "Hello," : `Hi ${to.name},` },
		{
			kind: "p",
			text: child
				? `${time}. That's the minute ${to.name} walked through our gate at Welcome Centre Hotels on Saturday 5th December, number ${to.morningPlace} of the ${MORNING_CHECKINS} people who came to the Morning Workout.`
				: `${time}. That's the minute you walked through our gate at Welcome Centre Hotels on Saturday 5th December. You were number ${to.morningPlace} of the ${MORNING_CHECKINS} people who came to the Morning Workout.`,
		},
		{
			kind: "p",
			text: `We planned for 200 people, and more than 600 signed up. On the morning it came down to who would set an alarm on a Saturday and actually come, and you did. ${child ? "Thank you for getting them there." : "Thank you for being one of them."}`,
		},
		...(to.alsoRave
			? [{ kind: "p", text: "You stayed for the after party too, so you gave us your whole Saturday. Thank you for that." } as const]
			: []),
		...(to.children.length > 0 ? [{ kind: "p", text: `And thank you for bringing ${joinNames(to.children)} with you.` } as const] : []),
		{ kind: "p", text: `The photos and videos are up. Go and find ${child ? to.name : "yourself"} in them:` },
		{ kind: "button", label: "Find yourself in the photos" },
		{
			kind: "p",
			text: `If ${child ? to.name : "you"} ${child && to.name.includes(" and ") ? "are" : child ? "is" : "are"} in one you would rather we did not share, reply to this email and we will take it down.`,
		},
		{ kind: "folders" },
		...HOLIDAYS,
		{ kind: "heading", text: "Keep the 5th" },
		{
			kind: "p",
			text: "Here is a small gift for the new year. On Saturday 5th December you made time for your body. Do it again on the 5th of every month, for an hour. A workout, a long walk or a stretch on your bedroom floor all count.",
		},
		{
			kind: "p",
			text: child
				? `Set a reminder now for ${time} on Tuesday 5th January 2027, the minute ${to.name} walked in on Saturday, and make that hour a family one. Then reply to this email and tell us what you did.`
				: `Set a reminder now for ${time} on Tuesday 5th January 2027, the minute you walked in on Saturday. When it goes off, move. Then reply to this email and tell us what you did.`,
		},
	];
	return {
		subject: `You walked in at ${time}. Thank you, and happy holidays`,
		preview: `${child ? `${to.name} ${to.name.includes(" and ") ? "were" : "was"}` : "You were"} number ${to.morningPlace} of the ${MORNING_CHECKINS} people at the Morning Workout. The photos and videos are up.`,
		blocks,
	};
}

function emailB(to: ThankYouEmailFor) {
	const time = spokenTime(to.gateAt!);
	const blocks: Block[] = [
		{ kind: "p", text: `Hi ${to.name},` },
		{ kind: "p", text: `${time}. That's the minute you walked into the after party at Welcome Centre Hotels on Saturday 5th December.` },
		{
			kind: "p",
			text: "By then the Morning Workout was long over and the music had started. Thank you for coming out, and for being part of the crowd that made it a party.",
		},
		{ kind: "p", text: "The photos and videos are up. Go and find yourself in them:" },
		{ kind: "button", label: "Find yourself in the photos" },
		{ kind: "p", text: "If you are in one you would rather we did not share, reply to this email and we will take it down." },
		{ kind: "folders" },
		...HOLIDAYS,
		{ kind: "heading", text: "Keep the 5th" },
		{
			kind: "p",
			text: "Here is a small gift for the new year. On Saturday 5th December you came out and danced. Do it again on the 5th of every month, even if it is one song.",
		},
		{
			kind: "p",
			text: `Set a reminder now for ${time} on Tuesday 5th January 2027, the minute you walked in on Saturday. When it goes off, play one song you love at full volume and dance to all of it. Then reply to this email and tell us which song.`,
		},
	];
	return {
		subject: `You walked into the after party at ${time}. Thank you`,
		preview: "The photos and videos from Saturday night are up, and we have a small gift for your new year.",
		blocks,
	};
}

function emailC(to: ThankYouEmailFor) {
	const child = to.audience === "child";
	const ticket = to.audience === "ticket" || to.signedUpAt === null;
	const time = ticket ? null : spokenTime(to.signedUpAt!);
	const opening: Block[] = ticket
		? [{ kind: "p", text: "We missed you at Fit Africa Fest on Saturday 5th December." }]
		: [
				{
					kind: "p",
					text: `${time} on ${lagosOrdinalDay(to.signedUpAt!)}. ${child ? `That's the minute you signed ${to.name} up for Fit Africa Fest.` : "That's the minute you signed up for Fit Africa Fest."}`,
				},
				{
					kind: "p",
					text: `Something got in the way on the day, and in December that happens to all of us. The sign-up still counts. ${child ? "It was you deciding to make time for their health" : "It was you deciding to make time for your body"}, and we would hate for that decision to go to waste.`,
				},
			];
	const blocks: Block[] = [
		{ kind: "p", text: child ? "Hello," : `Hi ${to.name},` },
		...opening,
		{
			kind: "p",
			text: `The Morning Workout went ahead with ${MORNING_CHECKINS} people at Welcome Centre Hotels, and the photos and videos are up, so you can see what it looked like:`,
		},
		{ kind: "button", label: "See Saturday 5th December" },
		{ kind: "folders" },
		...HOLIDAYS,
		{ kind: "heading", text: "Keep the 5th" },
		{
			kind: "p",
			text: "Here is a small gift for the new year. Saturday 5th December was ours, and Tuesday 5th January 2027 can be yours. On the 5th of every month, give your body an hour. A workout, a long walk or a stretch on your bedroom floor all count.",
		},
		{
			kind: "p",
			text: `Set a reminder now for ${GATE_OPENED} on Tuesday 5th January, the minute our gate opened on Saturday${child ? ", and make the hour a family one" : ""}. When it goes off, move. Then reply to this email and tell us what you did.`,
		},
	];
	return {
		subject: ticket ? "We missed you on Saturday. We still want to thank you" : `You signed up at ${time}. We still want to thank you`,
		preview: "The photos from Saturday 5th December are up, and we have a small gift for your new year.",
		blocks,
	};
}

function asText(blocks: Block[], driveLink: string): string {
	return blocks
		.map((b) =>
			b.kind === "p" ? b.text : b.kind === "heading" ? b.text : b.kind === "button" ? `${b.label}: ${driveLink}` : b.kind === "folders" ? [MORE_FOLDERS_LINE, ...MORE_FOLDERS.map((f) => `${f.label}: ${f.url}`)].join("\n\n") : "With love from all of us on the Organising Committee,\n\nFit Africa Fest",
		)
		.join("\n\n");
}

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function asHtml(blocks: Block[], driveLink: string, preview: string): string {
	const link = escapeHtml(driveLink);
	const body = blocks
		.map((b) => {
			if (b.kind === "p") return `<p style="margin:0 0 16px">${escapeHtml(b.text)}</p>`;
			if (b.kind === "heading") return `<p style="margin:24px 0 8px;font-weight:bold;font-size:18px">${escapeHtml(b.text)}</p>`;
			if (b.kind === "button") {
				return `<p style="margin:0 0 16px;text-align:center"><a href="${link}" style="display:inline-block;padding:12px 24px;background:#0b0c0e;color:#e6ff3a;font-weight:bold;text-decoration:none;border-radius:999px">${escapeHtml(b.label)}</a></p>
<p style="margin:0 0 16px;font-size:14px;color:#5d6066">If the button does not work, open this link: <a href="${link}" style="color:#0b0c0e;word-break:break-all">${link}</a></p>`;
			}
			if (b.kind === "folders") {
				return [
					`<p style="margin:0 0 8px">${escapeHtml(MORE_FOLDERS_LINE)}</p>`,
					...MORE_FOLDERS.map((f) => `<p style="margin:0 0 8px"><a href="${escapeHtml(f.url)}" style="color:#0b0c0e;font-weight:bold">${escapeHtml(f.label)}</a></p>`),
				].join("\n");
			}
			return `<p style="margin:24px 0 0">With love from all of us on the Organising Committee,</p>
<p style="margin:8px 0 0;font-weight:bold">Fit Africa Fest</p>`;
		})
		.join("\n");
	return `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f3f3ef;color:#0b0c0e;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
${EMAIL_HEADER}
<div style="max-width:480px;margin:0 auto;background:#ffffff;padding:24px;border-radius:12px">
${body}
</div>
</body>
</html>`;
}
