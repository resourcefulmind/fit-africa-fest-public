import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { LOGO_MAX_BYTES, readLogo } from "../../src/lib/content/logos";
import { addSponsor, listSponsors, moveSponsor, removeSponsor, updateSponsor } from "../../src/lib/content/sponsors";

const NOW = Date.parse("2026-10-20T10:00:00+01:00");
const store = { db: env.DB, media: env.MEDIA };

// The first bytes of each format, padded: enough for the sniffing the store does.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const WEBP = new TextEncoder().encode("RIFF\x10\x00\x00\x00WEBPVP8 ");
const SVG = new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>');

const file = (bytes: Uint8Array, type = "image/png") => new File([new Uint8Array(bytes)], "logo", { type });
const storedLogos = async () => (await env.MEDIA.list({ prefix: "logo/" })).keys.length;

beforeEach(async () => {
	await env.DB.exec("DELETE FROM sponsors");
	for (const key of (await env.MEDIA.list({ prefix: "logo/" })).keys) await env.MEDIA.delete(key.name);
});

describe("Sponsors", () => {
	it("stores a Sponsor's logo in KV and serves it back with the type its bytes show", async () => {
		const added = await addSponsor(store, { name: "Sample Water Co", website: "https://example.com/water" }, file(PNG), NOW);
		if (!added.ok) throw new Error(`add failed: ${JSON.stringify(added)}`);

		const [sponsor] = await listSponsors(env.DB);
		expect(sponsor).toMatchObject({ id: added.id, name: "Sample Water Co", website: "https://example.com/water" });
		expect(sponsor.logoUrl).toMatch(/^\/media\/logos\/[0-9a-f-]{36}$/);

		const logo = await readLogo(env.MEDIA, sponsor.logoUrl!.split("/").pop()!);
		expect(logo?.type).toBe("image/png");
		expect(new Uint8Array(logo!.body)).toEqual(PNG);
	});

	it("accepts PNG, JPEG, WebP and SVG, whatever type the browser claimed", async () => {
		const cases: [Uint8Array, string][] = [
			[JPEG, "image/jpeg"],
			[WEBP, "image/webp"],
			[SVG, "image/svg+xml"],
		];
		for (const [bytes, type] of cases) {
			const added = await addSponsor(store, { name: type, website: "" }, file(bytes, "application/octet-stream"), NOW);
			expect(added.ok, type).toBe(true);
		}
		const types = await Promise.all((await listSponsors(env.DB)).map(async (s) => (await readLogo(env.MEDIA, s.logoUrl!.split("/").pop()!))?.type));
		expect(types).toEqual(["image/jpeg", "image/webp", "image/svg+xml"]);
	});

	it("shows the name instead when there is no logo", async () => {
		await addSponsor(store, { name: "Sample Gym Kit", website: "" }, null, NOW);

		expect(await listSponsors(env.DB)).toMatchObject([{ name: "Sample Gym Kit", website: null, logoUrl: null }]);
	});

	it("refuses a file that is not an image, a logo over the size limit, and a website that is not a web address", async () => {
		const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
		expect(await addSponsor(store, { name: "A", website: "" }, file(html, "image/png"), NOW)).toEqual({ ok: false, reason: "invalid", field: "logo" });

		const big = new Uint8Array(LOGO_MAX_BYTES + 1);
		big.set(PNG);
		expect(await addSponsor(store, { name: "A", website: "" }, file(big), NOW)).toEqual({ ok: false, reason: "invalid", field: "logo" });

		for (const website of ["javascript:alert(1)", "ftp://example.com", "not a url"]) {
			expect(await addSponsor(store, { name: "A", website }, null, NOW), website).toEqual({ ok: false, reason: "invalid", field: "website" });
		}
		expect(await addSponsor(store, { name: " ", website: "" }, null, NOW)).toEqual({ ok: false, reason: "invalid", field: "name" });

		expect(await listSponsors(env.DB)).toEqual([]);
		expect(await storedLogos()).toBe(0);
	});

	it("an empty file input keeps the logo the Sponsor already has", async () => {
		const added = await addSponsor(store, { name: "A", website: "" }, file(PNG), NOW);
		if (!added.ok) throw new Error("add failed");
		const before = (await listSponsors(env.DB))[0].logoUrl;

		await updateSponsor(store, added.id, { name: "A renamed", website: "" }, new File([], ""), NOW);

		expect(await listSponsors(env.DB)).toMatchObject([{ name: "A renamed", logoUrl: before }]);
	});

	it("replacing or removing a logo deletes the old one from KV, and so does removing the Sponsor", async () => {
		const added = await addSponsor(store, { name: "A", website: "" }, file(PNG), NOW);
		if (!added.ok) throw new Error("add failed");
		const first = (await listSponsors(env.DB))[0].logoUrl;

		await updateSponsor(store, added.id, { name: "A", website: "" }, file(JPEG), NOW);
		const second = (await listSponsors(env.DB))[0].logoUrl;
		expect(second).not.toBe(first);
		expect(await readLogo(env.MEDIA, first!.split("/").pop()!)).toBeNull();
		expect(await storedLogos()).toBe(1);

		await updateSponsor(store, added.id, { name: "A", website: "", removeLogo: true }, null, NOW);
		expect((await listSponsors(env.DB))[0].logoUrl).toBeNull();
		expect(await storedLogos()).toBe(0);

		await updateSponsor(store, added.id, { name: "A", website: "" }, file(PNG), NOW);
		expect(await removeSponsor(store, added.id)).toEqual({ ok: true, id: added.id });
		expect(await listSponsors(env.DB)).toEqual([]);
		expect(await storedLogos()).toBe(0);
	});

	it("moves a Sponsor along the logo wall", async () => {
		await addSponsor(store, { name: "A", website: "" }, null, NOW);
		const b = await addSponsor(store, { name: "B", website: "" }, null, NOW);
		if (!b.ok) throw new Error("add failed");

		await moveSponsor(env.DB, b.id, "up");

		expect((await listSponsors(env.DB)).map((s) => s.name)).toEqual(["B", "A"]);
	});

	it("reads nothing for an unknown or malformed logo id", async () => {
		expect(await readLogo(env.MEDIA, "00000000-0000-4000-8000-000000000000")).toBeNull();
		expect(await readLogo(env.MEDIA, "../settings")).toBeNull();
	});
});
