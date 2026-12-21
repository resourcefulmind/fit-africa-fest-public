import { auditAfter } from "./audit";

/**
 * Fit Africa Fest's Instagram and TikTok accounts, held in `site_settings`
 * and set in Admin settings. The footer links to each profile, and
 * `/instagram` and `/tiktok` forward to it: the codes printed on the
 * Wristbands open those, so a renamed account needs an edit here, not a
 * reprint.
 */
export type Platform = "instagram" | "tiktok";

export interface Socials {
	/** The handle without its '@', lower case, or null to hide it. */
	instagram: string | null;
	tiktok: string | null;
}

const PLATFORMS: Record<Platform, { name: string; host: string; handle: RegExp; profile: (handle: string) => string }> = {
	instagram: {
		name: "Instagram",
		host: "instagram.com",
		handle: /^[a-z0-9._]{1,30}$/,
		profile: (handle) => `https://www.instagram.com/${handle}/`,
	},
	tiktok: {
		name: "TikTok",
		host: "tiktok.com",
		handle: /^[a-z0-9._]{2,24}$/,
		profile: (handle) => `https://www.tiktok.com/@${handle}`,
	},
};

export async function loadSocials(db: D1Database): Promise<Socials> {
	const row = await db
		.prepare("SELECT instagram_handle AS instagram, tiktok_handle AS tiktok FROM site_settings WHERE id = 1")
		.first<Socials>();
	if (!row) throw new Error("site_settings row is missing: apply the D1 migrations");
	return row;
}

/**
 * What an Admin typed as a handle: "@name", "name" or the profile link the
 * app shares (its tracking query dropped). Null for empty, undefined when it
 * is not a handle on that platform.
 */
export function parseHandle(platform: Platform, input: string): string | null | undefined {
	const typed = input.trim();
	if (typed === "") return null;
	const { host, handle } = PLATFORMS[platform];
	let name = typed;
	if (typed.includes("/")) {
		const absolute = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
		if (!URL.canParse(absolute)) return undefined;
		const url = new URL(absolute);
		const hostname = url.hostname.toLowerCase();
		if (hostname !== host && !hostname.endsWith(`.${host}`)) return undefined;
		name = url.pathname.split("/").filter(Boolean)[0] ?? "";
	}
	name = name.replace(/^@/, "").toLowerCase();
	return handle.test(name) ? name : undefined;
}

export interface SocialLink {
	platform: Platform;
	/** "Instagram" */
	name: string;
	/** "@fitafricafest" */
	handle: string;
	href: string;
}

/** The accounts that are set, as links to their profiles. */
export function socialLinks(socials: Socials): SocialLink[] {
	return (Object.keys(PLATFORMS) as Platform[]).flatMap((platform) => {
		const handle = socials[platform];
		if (handle === null) return [];
		return [{ platform, name: PLATFORMS[platform].name, handle: `@${handle}`, href: PLATFORMS[platform].profile(handle) }];
	});
}

/** Where `/instagram` or `/tiktok` goes: the profile, or Home while no account is set. */
export function socialTarget(socials: Socials, platform: Platform): string {
	const handle = socials[platform];
	return handle === null ? "/" : PLATFORMS[platform].profile(handle);
}

export type SaveSocialsResult = { ok: true; changed: boolean } | { ok: false; reason: "invalid"; fields: Platform[] };

/** Saves both handles; an empty field hides that link. Logged in the audit log as one setting. */
export async function saveSocials(
	db: D1Database,
	input: Record<Platform, string>,
	by: number,
	now: number,
): Promise<SaveSocialsResult> {
	const instagram = parseHandle("instagram", input.instagram);
	const tiktok = parseHandle("tiktok", input.tiktok);
	const fields: Platform[] = [];
	if (instagram === undefined) fields.push("instagram");
	if (tiktok === undefined) fields.push("tiktok");
	if (instagram === undefined || tiktok === undefined) return { ok: false, reason: "invalid", fields };

	const [saved] = await db.batch([
		db
			.prepare(
				`UPDATE site_settings SET instagram_handle = ?1, tiktok_handle = ?2, updated_at = ?3
				  WHERE id = 1 AND (instagram_handle IS NOT ?1 OR tiktok_handle IS NOT ?2)`,
			)
			.bind(instagram, tiktok, now),
		auditAfter(db, { by, action: "setting.changed", subject: "setting", subjectId: "socials", now }),
	]);
	return { ok: true, changed: saved.meta.changes === 1 };
}
