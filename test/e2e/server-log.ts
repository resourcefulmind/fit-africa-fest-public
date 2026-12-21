import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The e2e server's output. With no RESEND_API_KEY the Worker logs each email
 * instead of sending it, so tests read sign-in links from here.
 */
export const SERVER_LOG = path.resolve(".wrangler/e2e/server.log");

/** Up to 20 bootstrap Admins, one per test that needs to start as an Admin. */
export const BOOTSTRAP_ADMINS = Array.from({ length: 20 }, (_, i) => `e2e-admin-${i + 1}@example.test`);

/** Waits for the sign-in link most recently logged for `email` after `since` bytes of log. */
export async function signInLinkFor(email: string, since: number, timeoutMs = 10_000): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const log = (await readFile(SERVER_LOG, "utf8")).slice(since);
		const blocks = log.split("[email not sent: RESEND_API_KEY is unset] ").filter((b) => b.startsWith(`to=${email} `));
		const link = blocks.at(-1)?.match(/https?:\/\/\S+\/signin\/verify\?t=[\w-]+/)?.[0];
		if (link) return link;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`no sign-in link logged for ${email}`);
}

/** The log's current length, to read only what a test causes. */
export async function logMark(): Promise<number> {
	return (await readFile(SERVER_LOG, "utf8").catch(() => "")).length;
}

/** The text of every email logged to `email` after `since`, oldest first. */
export async function emailsLoggedTo(email: string, since: number): Promise<string[]> {
	const log = (await readFile(SERVER_LOG, "utf8")).slice(since);
	return log.split("[email not sent: RESEND_API_KEY is unset] ").filter((block) => block.startsWith(`to=${email} `));
}

/** True when anything was emailed to `email` after `since`. */
export async function anyEmailTo(email: string, since: number): Promise<boolean> {
	return (await readFile(SERVER_LOG, "utf8")).slice(since).includes(`to=${email} `);
}
