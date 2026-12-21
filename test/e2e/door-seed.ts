import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import type { BrowserContext } from "@playwright/test";

// Door specs write their people and a Door Staff session straight to the
// local D1, so they spend none of the 30 daily sign-in links and need no sales
// through Register. The run's reset (playwright.config.ts) clears the Tickets,
// Sweat Passes and sessions.

/** Runs `sql` on the local D1, trying again while another spec's write holds the database. */
export function localSql(sql: string): void {
	for (let attempt = 1; ; attempt++) {
		try {
			execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--command", sql], { stdio: "pipe" });
			return;
		} catch (error) {
			if (attempt === 8 || !String((error as { stderr?: Buffer }).stderr).includes("SQLITE_BUSY")) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * attempt);
		}
	}
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A new 26-character code, as Tickets and Sweat Passes have. */
export function newCode(): string {
	return Array.from(randomBytes(26), (b) => BASE32[b % 32]).join("");
}

/** International digits for a made-up Nigerian mobile number. */
export const newPhone = () => `234803${String(randomBytes(4).readUInt32BE() % 10_000_000).padStart(7, "0")}`;

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

export interface SeedTicket {
	name: string;
	code: string;
	phone?: string | null;
}

/** A paid (or cancelled) Registration with its Guest's Ticket and, if given, a Plus-One's. */
export function ticketsSql(guest: SeedTicket, plusOne?: SeedTicket, { cancelled = false } = {}): string {
	const id = crypto.randomUUID();
	const at = Date.now();
	const phone = guest.phone ?? newPhone();
	const status = cancelled ? "cancelled" : "paid";
	const cancel = cancelled ? `${at}, (SELECT id FROM staff ORDER BY id LIMIT 1), 'e2e'` : "NULL, NULL, NULL";
	const ticket = (t: SeedTicket, kind: string, tPhone: string | null) =>
		`INSERT INTO tickets (id, registration_id, kind, name, phone, code, created_at)
		 VALUES (${quote(crypto.randomUUID())}, ${quote(id)}, '${kind}', ${quote(t.name)}, ${tPhone === null ? "NULL" : quote(tPhone)}, ${quote(t.code)}, ${at});`;
	return `INSERT INTO registrations (id, status, channel, guest_name, guest_phone, has_plus_one, amount_due, paid_at, created_at, cancelled_at, cancelled_by, cancel_note)
		VALUES (${quote(id)}, '${status}', 'online', ${quote(guest.name)}, ${quote(phone)}, ${plusOne ? 1 : 0}, 5000000, ${at}, ${at}, ${cancel});
		${ticket(guest, "guest", phone)}
		${plusOne ? ticket(plusOne, "plus_one", plusOne.phone ?? null) : ""}`;
}

/** A Sweat Pass, a child's when `minor`. */
export function sweatPassSql(name: string, code: string, { minor = false } = {}): string {
	const n = randomBytes(6).toString("hex");
	return `INSERT INTO sweat_passes (id, code, name, phone, email, for_minor, created_at)
		VALUES (${quote(crypto.randomUUID())}, ${quote(code)}, ${quote(name)}, ${quote(newPhone())}, 'e2e-door-${n}@example.test', ${minor ? 1 : 0}, ${Date.now()});`;
}

/**
 * Adds a Door Staff member (or, with `role`, an Admin or a Rep) and an open
 * session for them, and gives `context` the session cookie, as signing in
 * would. It spends none of the 30 daily sign-in links the specs share.
 */
export async function signInAsDoorStaff(context: BrowserContext, baseURL: string, name = "Bola Door", role: "door" | "admin" | "rep" = "door"): Promise<void> {
	const token = randomBytes(32).toString("base64url");
	const hash = createHash("sha256").update(token).digest("base64url");
	const email = `e2e-door-${randomBytes(6).toString("hex")}@example.test`;
	const now = Date.now();
	localSql(`INSERT INTO staff (email, name, role, created_at) VALUES (${quote(email)}, ${quote(name)}, '${role}', ${now});
		INSERT INTO sessions (token_hash, staff_id, created_at, expires_at) SELECT ${quote(hash)}, id, ${now}, ${now + 86_400_000} FROM staff WHERE email = ${quote(email)};`);
	await context.addCookies([{ name: "__Host-ffa_session", value: token, domain: new URL(baseURL).hostname, path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
}
