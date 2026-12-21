import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { listAudit } from "../../src/lib/audit";
import { addStaff, findActiveStaff } from "../../src/lib/auth/staff";
import { loadSocials, parseHandle, saveSocials, socialLinks, socialTarget } from "../../src/lib/socials";

const NOW = Date.parse("2026-11-02T10:00:00+01:00");
let adminId: number;

beforeAll(async () => {
	await addStaff(env.DB, { email: "socials-admin@example.test", name: "Socials Admin", role: "admin" }, NOW);
	adminId = (await findActiveStaff(env.DB, "socials-admin@example.test"))!.id;
});

describe("a handle as an Admin types it", () => {
	it("takes the handle with or without its @, in any case", () => {
		expect(parseHandle("instagram", "@FitAfricaFest")).toBe("fitafricafest");
		expect(parseHandle("tiktok", " fit.africa_fest ")).toBe("fit.africa_fest");
	});

	it("takes the profile link the app shares, dropping its tracking", () => {
		expect(parseHandle("instagram", "https://www.instagram.com/fitnessfirsf1?exln=YmU5MWt0OWMyamRi&utm_source=qr")).toBe("fitnessfirsf1");
		expect(parseHandle("tiktok", "https://www.tiktok.com/@fitnessfestf1?_r=1&_t=ZS-9B0qWsm20er")).toBe("fitnessfestf1");
		expect(parseHandle("instagram", "instagram.com/fitafricafest/")).toBe("fitafricafest");
	});

	it("reads empty as no account", () => {
		expect(parseHandle("instagram", "  ")).toBeNull();
	});

	it("refuses another site's link and what no account can be called", () => {
		expect(parseHandle("instagram", "https://www.tiktok.com/@fitafricafest")).toBeUndefined();
		expect(parseHandle("tiktok", "https://example.com/@fitafricafest")).toBeUndefined();
		expect(parseHandle("instagram", "fit africa fest")).toBeUndefined();
		expect(parseHandle("tiktok", "f")).toBeUndefined();
		expect(parseHandle("instagram", "a".repeat(31))).toBeUndefined();
	});
});

describe("the accounts on the site", () => {
	it("links each set account to its profile, and hides one left empty", () => {
		expect(socialLinks({ instagram: "fitafricafest", tiktok: null })).toEqual([
			{ platform: "instagram", name: "Instagram", handle: "@fitafricafest", href: "https://www.instagram.com/fitafricafest/" },
		]);
	});

	it("forwards a Wristband's code to the profile, or Home while none is set", () => {
		expect(socialTarget({ instagram: null, tiktok: "fitafricafest" }, "tiktok")).toBe("https://www.tiktok.com/@fitafricafest");
		expect(socialTarget({ instagram: null, tiktok: "fitafricafest" }, "instagram")).toBe("/");
	});

	it("starts with Fit Africa Fest's own accounts", async () => {
		expect(await loadSocials(env.DB)).toEqual({ instagram: "fitnessfirsf1", tiktok: "fitnessfestf1" });
	});

	it("saves both handles, logs the change once, and refuses a bad one without saving either", async () => {
		expect(await saveSocials(env.DB, { instagram: "@Fit.Africa.Fest", tiktok: "" }, adminId, NOW)).toEqual({ ok: true, changed: true });
		expect(await loadSocials(env.DB)).toEqual({ instagram: "fit.africa.fest", tiktok: null });
		expect(await saveSocials(env.DB, { instagram: "fit.africa.fest", tiktok: "" }, adminId, NOW)).toEqual({ ok: true, changed: false });
		expect(await saveSocials(env.DB, { instagram: "fitafricafest", tiktok: "not a handle" }, adminId, NOW)).toEqual({
			ok: false,
			reason: "invalid",
			fields: ["tiktok"],
		});
		expect(await loadSocials(env.DB)).toEqual({ instagram: "fit.africa.fest", tiktok: null });
		const logged = (await listAudit(env.DB)).filter((e) => e.subjectId === "socials");
		expect(logged).toHaveLength(1);
	});
});
