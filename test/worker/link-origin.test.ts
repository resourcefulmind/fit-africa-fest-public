import { describe, expect, it } from "vitest";
import { linkOrigin } from "../../src/lib/auth/link-origin";

describe("linkOrigin", () => {
	it("uses the configured SITE_URL, whatever host the request named", () => {
		expect(linkOrigin("https://fitafricafest.com", new URL("https://fitafricafest.com/signin"))).toBe(
			"https://fitafricafest.com",
		);
		expect(linkOrigin("https://fitafricafest.com/", new URL("https://evil.example/signin"))).toBe(
			"https://fitafricafest.com",
		);
	});

	it("uses the local server for local development and tests", () => {
		expect(linkOrigin("https://fitafricafest.com", new URL("http://localhost:4410/signin"))).toBe("http://localhost:4410");
		expect(linkOrigin("https://fitafricafest.com", new URL("http://127.0.0.1:4321/signin"))).toBe("http://127.0.0.1:4321");
	});

	it("uses the request's own origin where no SITE_URL is set (staging and branch previews)", () => {
		expect(linkOrigin("", new URL("https://fit-africa-fest-staging.example.workers.dev/signin"))).toBe(
			"https://fit-africa-fest-staging.example.workers.dev",
		);
	});
});
