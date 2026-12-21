import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside workerd with the bindings from wrangler.jsonc (top level),
// backed by local Miniflare storage. Migrations are read here and applied to
// the local D1 before each test file by test/worker/apply-migrations.ts.
export default defineConfig(async () => {
	const migrations = await readD1Migrations("./migrations");

	return {
		plugins: [
			cloudflareTest({
				main: "./test/worker/entry.ts",
				wrangler: { configPath: "./wrangler.jsonc" },
				miniflare: {
					bindings: { TEST_MIGRATIONS: migrations },
				},
			}),
		],
		test: {
			include: ["test/worker/**/*.test.ts"],
			setupFiles: ["./test/worker/apply-migrations.ts"],
		},
	};
});
