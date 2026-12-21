import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { checkHealth } from "../../src/lib/health";

describe("health", () => {
	it("reports D1 migrated and KV reachable in a migrated environment", async () => {
		expect(await checkHealth(env)).toEqual({
			ok: true,
			environment: "production",
			d1: "ok",
			kv: "ok",
		});
	});
});
