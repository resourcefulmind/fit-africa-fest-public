// Worker entry point (wrangler.jsonc `main`). Astro serves every request;
// Cron Triggers run the jobs in src/server/cron.ts, matched by expression.
import { handle } from "@astrojs/cloudflare/handler";
import { edgeCached, publicPageCache } from "./lib/edge-cache";
import { EVERY_MINUTE, runMinuteJobs } from "./server/cron";

// Staff areas, sign-in and APIs are never cached, so they skip the cache lookup.
const UNCACHED = /^\/(admin|rep|door|api|signin|signout)(\/|$)/i;

export default {
	async fetch(request, env, ctx) {
		const render = () => handle(request, env, ctx);
		// In `astro dev` a cached page would hide the edit you just made.
		if (import.meta.env.DEV || UNCACHED.test(new URL(request.url).pathname)) return render();
		return edgeCached(request, render, { cache: await publicPageCache(), waitUntil: (write) => ctx.waitUntil(write) });
	},
	async scheduled(controller, env) {
		switch (controller.cron) {
			case EVERY_MINUTE:
				await runMinuteJobs(env, controller.scheduledTime);
				break;
			default:
				console.log(`[cron] no job for ${JSON.stringify(controller.cron)}`);
		}
	},
} satisfies ExportedHandler<Cloudflare.Env>;
