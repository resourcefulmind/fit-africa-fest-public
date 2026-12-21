import { publicPageCache, purgeContentPages } from "../edge-cache";
import type { ContentChange } from "./ordered";

/** What an Admin content form asked for. */
export type ContentAction = "add" | "update" | "remove" | "up" | "down";

const ACTIONS: readonly string[] = ["add", "update", "remove", "up", "down"];

export function readAction(form: FormData): { action: ContentAction; id: number } | null {
	const action = String(form.get("action") ?? "");
	const id = Number(form.get("id") ?? 0);
	if (!ACTIONS.includes(action) || !Number.isInteger(id)) return null;
	return { action: action as ContentAction, id };
}

export const field = (form: FormData, name: string) => {
	const value = form.get(name);
	return typeof value === "string" ? value : null;
};

export const fileField = (form: FormData, name: string): File | null => {
	const value = form.get(name);
	return value instanceof File ? value : null;
};

/** The message code shown after an edit: `add-ok`, `invalid-question`, `not-found`. */
export function outcome(action: ContentAction, result: ContentChange): string {
	if (result.ok) return action === "up" || action === "down" ? "move-ok" : `${action}-ok`;
	return result.reason === "invalid" ? `invalid-${result.field}` : result.reason;
}

const SHARED: Record<string, string> = {
	"add-ok": "Added. The public pages show it within a minute.",
	"update-ok": "Saved. The public pages show it within a minute.",
	"remove-ok": "Removed. It leaves the public pages within a minute.",
	"move-ok": "Moved. The public pages show the new order within a minute.",
	"not-found": "That entry is no longer there. Someone may have removed it.",
};

/** The text for a message code, with the page's own field messages. */
export function messageFor(code: string, fieldMessages: Record<string, string>): string | undefined {
	return SHARED[code] ?? fieldMessages[code];
}

/**
 * After a successful edit: drop this data centre's cached content pages, so
 * the Admin sees the change at once. Other data centres refresh within 60 s.
 */
export async function afterEdit(origin: string): Promise<void> {
	await purgeContentPages(await publicPageCache(), origin);
}
