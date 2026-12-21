import { describe, expect, it } from "vitest";
import { thankYouEmail, type ThankYouEmailFor } from "../../src/lib/email/thank-you-email";

const DRIVE = "https://drive.google.com/drive/folders/fit-africa-fest-2026";
const at = (iso: string) => Date.parse(iso);

const adultA: ThankYouEmailFor = {
	version: "A",
	audience: "adult",
	name: "Ada",
	children: [],
	alsoRave: false,
	gateAt: at("2026-12-05T07:43:00+01:00"),
	morningPlace: 38,
	signedUpAt: at("2026-11-26T23:14:00+01:00"),
	mailingList: false,
};

describe("the Thank-you Email", () => {
	it("tells someone who came to the Morning Workout their minute, their place and when to Keep the 5th", () => {
		const email = thankYouEmail(adultA, DRIVE);
		expect(email.subject).toBe("You walked in at 7:43am. Thank you, and happy holidays");
		expect(email.preview).toBe("You were number 38 of the 207 people at the Morning Workout. The photos and videos are up.");
		expect(email.text).toContain("Hi Ada,");
		expect(email.text).toContain(
			"7:43am. That's the minute you walked through our gate at Welcome Centre Hotels on Saturday 5th December. You were number 38 of the 207 people who came to the Morning Workout.",
		);
		expect(email.text).toContain("Set a reminder now for 7:43am on Tuesday 5th January 2027, the minute you walked in on Saturday.");
		expect(email.text).toContain(DRIVE);
		expect(email.html).toContain(`href="${DRIVE}"`);
		expect(email.text).not.toContain("after party too");
		expect(email.text).not.toContain("Mailing List");
	});

	it("adds the after party, the children who came and the Mailing List line only when they apply", () => {
		const email = thankYouEmail({ ...adultA, alsoRave: true, children: ["Tobi", "Ada"], mailingList: true }, DRIVE);
		expect(email.text).toContain("You stayed for the after party too, so you gave us your whole Saturday. Thank you for that.");
		expect(email.text).toContain("And thank you for bringing Tobi and Ada with you.");
		expect(email.text).toContain("You are on the Mailing List, so you will hear from us when the next Fit Africa Fest is announced.");
	});

	it("writes to the parent about the children who came", () => {
		const email = thankYouEmail({ ...adultA, audience: "child", name: "Lanre and Kemi", gateAt: at("2026-12-05T09:00:00+01:00"), morningPlace: 3 }, DRIVE);
		expect(email.text).toContain("Hello,");
		expect(email.text).toContain(
			"9am. That's the minute Lanre and Kemi walked through our gate at Welcome Centre Hotels on Saturday 5th December, number 3 of the 207 people who came to the Morning Workout.",
		);
		expect(email.text).toContain("Thank you for getting them there.");
		expect(email.text).toContain("Go and find Lanre and Kemi in them:");
		expect(email.text).toContain("make that hour a family one");
	});

	it("tells someone who came only to the after party their minute, even after midnight", () => {
		const email = thankYouEmail(
			{ ...adultA, version: "B", gateAt: at("2026-12-06T00:30:00+01:00"), morningPlace: null },
			DRIVE,
		);
		expect(email.subject).toBe("You walked into the after party at 12:30am. Thank you");
		expect(email.text).toContain("12:30am. That's the minute you walked into the after party at Welcome Centre Hotels on Saturday 5th December.");
		expect(email.text).toContain("play one song you love at full volume");
	});

	it("thanks someone who signed up and did not come with the minute they signed up", () => {
		const email = thankYouEmail({ ...adultA, version: "C", gateAt: null, morningPlace: null }, DRIVE);
		expect(email.subject).toBe("You signed up at 11:14pm. We still want to thank you");
		expect(email.text).toContain("11:14pm on Thursday 26th November. That's the minute you signed up for Fit Africa Fest.");
		expect(email.text).toContain("The sign-up still counts.");
		expect(email.text).toContain("Set a reminder now for 7:20am on Tuesday 5th January, the minute our gate opened on Saturday.");
	});

	it("gives a Ticket holder who did not come the wording without a sign-up time", () => {
		const email = thankYouEmail({ ...adultA, version: "C", audience: "ticket", gateAt: null, morningPlace: null, signedUpAt: null }, DRIVE);
		expect(email.text).toContain("We missed you at Fit Africa Fest on Saturday 5th December.");
		expect(email.text).not.toContain("signed up");
		expect(email.text).not.toContain("The sign-up still counts.");
	});

	it("points every version to the two other folders of photos and videos under the button", () => {
		const second = "https://drive.google.com/drive/folders/second-folder";
		const third = "https://drive.google.com/drive/folders/third-folder";
		const versions: ThankYouEmailFor[] = [
			adultA,
			{ ...adultA, audience: "child", name: "Lanre and Kemi" },
			{ ...adultA, version: "B", gateAt: at("2026-12-05T22:15:00+01:00"), morningPlace: null },
			{ ...adultA, version: "C", gateAt: null, morningPlace: null },
			{ ...adultA, version: "C", audience: "child", name: "Tobi", gateAt: null, morningPlace: null },
			{ ...adultA, version: "C", audience: "ticket", gateAt: null, morningPlace: null, signedUpAt: null },
		];
		for (const to of versions) {
			const email = thankYouEmail(to, DRIVE);
			expect(email.text).toContain(`There are more photos and videos from the day in these two folders too:\n\nSecond folder: ${second}\n\nThird folder: ${third}`);
			expect(email.text.indexOf(DRIVE)).toBeLessThan(email.text.indexOf(second));
			// The take-down offer follows the photos it is about, so "one" cannot read as a folder.
			if (to.version !== "C") expect(email.text.indexOf("we will take it down")).toBeLessThan(email.text.indexOf("these two folders"));
			expect(email.html).toContain("There are more photos and videos from the day in these two folders too:");
			expect(email.html).toContain(`href="${second}"`);
			expect(email.html).toContain(">Second folder</a>");
			expect(email.html).toContain(`href="${third}"`);
			expect(email.html).toContain(">Third folder</a>");
		}
	});

	it("never carries an em-dash, and escapes a name in the HTML", () => {
		for (const version of ["A", "B", "C"] as const) {
			const email = thankYouEmail({ ...adultA, version, name: "<Ada>", children: ["Tobi"], alsoRave: true, mailingList: true }, DRIVE);
			expect(`${email.subject}${email.preview}${email.text}${email.html}`).not.toMatch(/—/);
			expect(email.html).toContain("Hi &lt;Ada&gt;,");
		}
	});
});
