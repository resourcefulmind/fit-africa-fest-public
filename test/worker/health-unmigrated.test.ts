import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { checkHealth } from "../../src/lib/health";

// Its own file: storage is shared by the tests in one file and isolated
// between files, so dropping the table here cannot leak into other tests.
describe("health without migrations", () => {
	it("reports an unmigrated D1 when the migrations have not been applied", async () => {
		await env.DB.prepare("DROP TABLE settings").run();

		expect(await checkHealth(env)).toEqual({
			ok: false,
			environment: "production",
			d1: "unmigrated",
			kv: "ok",
		});
	});
});
