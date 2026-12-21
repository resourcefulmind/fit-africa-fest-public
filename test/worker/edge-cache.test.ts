import { describe, expect, it } from "vitest";
import { edgeCached, PUBLIC_PAGE_CACHE, purgeContentPages } from "../../src/lib/edge-cache";

/** A stand-in for Astro's render: counts calls and answers with the current content. */
function site(content: { text: string }, headers: HeadersInit = { "Cache-Control": PUBLIC_PAGE_CACHE }) {
	const calls = { n: 0 };
	const render = async () => {
		calls.n += 1;
		return new Response(content.text, { headers: { "Content-Type": "text/html", ...Object.fromEntries(new Headers(headers)) } });
	};
	return { render, calls };
}

let counter = 0;
/** A fresh URL and cache per test, so tests never see each other's entries. */
async function fixture() {
	counter += 1;
	return {
		url: `https://fitafricafest.com/faq?case=${counter}-${crypto.randomUUID()}`,
		cache: await caches.open(`edge-cache-test-${counter}-${crypto.randomUUID()}`),
	};
}

describe("public pages cached at the edge", () => {
	it("serves a second visitor within 60 seconds from the cache, without rendering again", async () => {
		const { url, cache } = await fixture();
		const content = { text: "old answer" };
		const { render, calls } = site(content);
		const at = { now: 1_000_000 };
		const options = { cache, now: () => at.now };

		const first = await edgeCached(new Request(url), render, options);
		content.text = "new answer";
		at.now += 59_000;
		const second = await edgeCached(new Request(url), render, options);

		expect(await first.text()).toBe("old answer");
		expect(await second.text()).toBe("old answer");
		expect(second.headers.get("X-Edge-Cache")).toBe("HIT");
		expect(calls.n).toBe(1);
	});

	it("shows an Admin's edit once 60 seconds have passed since the cached render", async () => {
		const { url, cache } = await fixture();
		const content = { text: "old answer" };
		const { render } = site(content);
		const at = { now: 1_000_000 };
		const options = { cache, now: () => at.now };

		await edgeCached(new Request(url), render, options);
		content.text = "new answer";
		at.now += 60_000;
		const later = await edgeCached(new Request(url), render, options);

		expect(await later.text()).toBe("new answer");
		expect(later.headers.get("X-Edge-Cache")).toBe("MISS");
	});

	it("tells browsers not to keep their own copy, so the minute is never stretched", async () => {
		const { url, cache } = await fixture();
		const { render } = site({ text: "page" });

		const response = await edgeCached(new Request(url), render, { cache, now: () => 0 });

		expect(response.headers.get("Cache-Control")).toBe(PUBLIC_PAGE_CACHE);
		expect(PUBLIC_PAGE_CACHE).toBe("public, max-age=0, must-revalidate, s-maxage=60");
	});

	it("never caches staff pages, errors, cookies, non-GET requests or pages that did not opt in", async () => {
		const cases: [string, RequestInit, HeadersInit, number][] = [
			["staff page", {}, { "Cache-Control": "private, no-store" }, 200],
			["no opt-in", {}, {}, 200],
			["error", {}, { "Cache-Control": PUBLIC_PAGE_CACHE }, 500],
			["sets a cookie", {}, { "Cache-Control": PUBLIC_PAGE_CACHE, "Set-Cookie": "a=b" }, 200],
			["POST", { method: "POST", body: "x" }, { "Cache-Control": PUBLIC_PAGE_CACHE }, 200],
		];
		for (const [name, init, headers, status] of cases) {
			const { url, cache } = await fixture();
			const calls = { n: 0 };
			const render = async () => {
				calls.n += 1;
				return new Response(`render ${calls.n}`, { status, headers });
			};

			await edgeCached(new Request(url, init), render, { cache, now: () => 0 });
			const again = await edgeCached(new Request(url, init), render, { cache, now: () => 0 });

			expect(await again.text(), name).toBe("render 2");
		}
	});

	it("keeps a longer-lived response, such as a Sponsor logo, for its own s-maxage", async () => {
		const { url, cache } = await fixture();
		const { render, calls } = site({ text: "logo" }, { "Cache-Control": "public, max-age=31536000, immutable, s-maxage=86400" });
		const at = { now: 0 };
		const options = { cache, now: () => at.now };

		await edgeCached(new Request(url), render, options);
		at.now += 3_600_000;
		await edgeCached(new Request(url), render, options);

		expect(calls.n).toBe(1);
	});

	it("lets the Admin who edited see the change at once in their own data centre", async () => {
		const { cache } = await fixture();
		const content = { text: "old" };
		const { render } = site(content);
		const options = { cache, now: () => 0 };
		for (const path of ["/", "/programme", "/faq"]) await edgeCached(new Request(`https://fitafricafest.com${path}`), render, options);

		content.text = "new";
		await purgeContentPages(cache, "https://fitafricafest.com");

		for (const path of ["/", "/programme", "/faq"]) {
			const response = await edgeCached(new Request(`https://fitafricafest.com${path}`), render, options);
			expect(await response.text(), path).toBe("new");
		}
	});
});
