import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { calendarEvent, googleCalendarUrl, icsFile, programmeSpan } from "../../src/lib/calendar";
import { addProgrammeItem } from "../../src/lib/content/programme";

const ORIGIN = "https://fitafricafest.com";
const NOW = Date.parse("2026-10-21T10:00:00+01:00");
const TICKET = `${ORIGIN}/t/ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
const at = (time: string) => Date.parse(`2026-12-05T${time}:00+01:00`);

/** The lines of an .ics file with RFC 5545 folding undone. */
const unfold = (ics: string) => ics.replace(/\r\n /g, "").split("\r\n");

describe("Add to calendar", () => {
	it("is a whole-day event on 5 December while the Programme has no times", async () => {
		expect(await programmeSpan(env.DB)).toEqual({ first: null, last: null });
		const event = calendarEvent({ first: null, last: null }, ORIGIN);

		const lines = unfold(icsFile(event, NOW));
		expect(lines).toContain("DTSTART;VALUE=DATE:20261205");
		expect(lines).toContain("DTEND;VALUE=DATE:20261206");
		expect(lines).toContain("TRIGGER:-PT360M");
		expect(new URL(googleCalendarUrl(event)).searchParams.get("dates")).toBe("20261205/20261206");
	});

	it("runs from the first start to the last end on the Programme, to midnight while the last item has no end", async () => {
		await addProgrammeItem(env.DB, { title: "Check-in", description: "", label: "", startTime: "07:30", endTime: "" }, NOW);
		await addProgrammeItem(env.DB, { title: "Workouts", description: "", label: "", startTime: "08:00", endTime: "11:00" }, NOW);
		await addProgrammeItem(env.DB, { title: "Party", description: "", label: "", startTime: "22:00", endTime: "" }, NOW);

		const span = await programmeSpan(env.DB);
		expect(span).toEqual({ first: at("07:30"), last: Date.parse("2026-12-06T00:00:00+01:00") });

		const event = calendarEvent(span, ORIGIN);
		const lines = unfold(icsFile(event, NOW));
		expect(lines).toContain("DTSTART:20261205T063000Z");
		expect(lines).toContain("DTEND:20261205T230000Z");
		// 6pm on 4 December is 13 hours 30 minutes before a 7:30 start.
		expect(lines).toContain("TRIGGER:-PT810M");
		expect(new URL(googleCalendarUrl(event)).searchParams.get("dates")).toBe("20261205T063000Z/20261205T230000Z");
	});

	it("follows a night that ends after midnight to its end the next morning", async () => {
		await addProgrammeItem(env.DB, { title: "Checks", description: "", label: "", startTime: "06:00", endTime: "07:00" }, NOW);
		await addProgrammeItem(env.DB, { title: "Workout", description: "", label: "", startTime: "07:00", endTime: "11:00" }, NOW);
		await addProgrammeItem(env.DB, { title: "After party", description: "", label: "", startTime: "20:00", endTime: "04:00" }, NOW);

		const span = await programmeSpan(env.DB);
		expect(span).toEqual({ first: at("06:00"), last: Date.parse("2026-12-06T04:00:00+01:00") });
		const lines = unfold(icsFile(calendarEvent(span, ORIGIN), NOW));
		expect(lines).toContain("DTSTART:20261205T050000Z");
		expect(lines).toContain("DTEND:20261206T030000Z");
	});

	it("falls back to a whole day when the Programme has a start and nothing after it", () => {
		expect(calendarEvent({ first: at("08:00"), last: at("08:00") }, ORIGIN).hours).toBeNull();
	});

	it("names the venue and the Programme, and on the Ticket page carries the Ticket link", () => {
		const open = calendarEvent({ first: null, last: null }, ORIGIN);
		expect(open.description).toBe(
			"Every gym and fitness crew, one floor. Bring your ticket QR code to the gate.\nProgramme: https://fitafricafest.com/programme",
		);

		const mine = calendarEvent({ first: null, last: null }, ORIGIN, TICKET);
		expect(mine.description).toBe(`Show your ticket QR code at the gate: ${TICKET}\nProgramme: https://fitafricafest.com/programme`);

		const google = new URL(googleCalendarUrl(mine));
		expect(google.origin + google.pathname).toBe("https://calendar.google.com/calendar/render");
		expect(google.searchParams.get("action")).toBe("TEMPLATE");
		expect(google.searchParams.get("text")).toBe("Fit Africa Fest");
		expect(google.searchParams.get("details")).toBe(mine.description);
		expect(google.searchParams.get("location")).toBe("Welcome Centre Hotels, 70 Airport Road, Orile Oshodi, Ikeja, Lagos");

		const lines = unfold(icsFile(mine, NOW));
		expect(lines).toContain("LOCATION:Welcome Centre Hotels\\, 70 Airport Road\\, Orile Oshodi\\, Ikeja\\, Lagos");
		expect(lines).toContain(`DESCRIPTION:Show your ticket QR code at the gate: ${TICKET}\\nProgramme: https://fitafricafest.com/programme`);
		expect(lines).toContain(`URL:${TICKET}`);
		expect(lines).toContain("SUMMARY:Fit Africa Fest");
		expect(lines).toContain("DESCRIPTION:Fit Africa Fest is tomorrow");
		expect(lines).toContain("DTSTAMP:20261021T090000Z");
	});

	it("writes a valid iCalendar file: CRLF lines no longer than 75 octets, one event with the same UID on every copy", () => {
		const ics = icsFile(calendarEvent({ first: null, last: null }, ORIGIN, TICKET), NOW);

		expect(ics.endsWith("\r\n")).toBe(true);
		expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
		for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
		const lines = unfold(ics);
		expect(lines[0]).toBe("BEGIN:VCALENDAR");
		expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
		expect(lines).toContain("UID:fit-africa-fest-2026@fitafricafest.com");
		expect(unfold(icsFile(calendarEvent({ first: null, last: null }, ORIGIN), NOW))).toContain(
			"UID:fit-africa-fest-2026@fitafricafest.com",
		);
	});
});
