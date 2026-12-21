import { checkLogo, deleteLogo, logoUrl, storeLogo } from "./logos";
import { changed, type ContentChange, type Direction, move, NEXT_POSITION, text } from "./ordered";

/** A Sponsor as the public pages show it: a logo, or the name when there is none. */
export interface Sponsor {
	id: number;
	name: string;
	website: string | null;
	logoUrl: string | null;
}

export interface SponsorInput {
	name: string | null;
	website: string | null;
	/** Drop the current logo and show the name instead. */
	removeLogo?: boolean;
}

export interface SponsorStore {
	db: D1Database;
	media: KVNamespace;
}

export const SPONSOR_LIMITS = { name: 80, website: 300 } as const;

export const LIST_SPONSORS = "SELECT id, name, website, logo_key FROM sponsors ORDER BY position, id";

interface SponsorRow {
	id: number;
	name: string;
	website: string | null;
	logo_key: string | null;
}

export const toSponsor = (row: SponsorRow): Sponsor => ({
	id: row.id,
	name: row.name,
	website: row.website,
	logoUrl: row.logo_key ? logoUrl(row.logo_key) : null,
});

export async function listSponsors(db: D1Database): Promise<Sponsor[]> {
	return (await db.prepare(LIST_SPONSORS).all<SponsorRow>()).results.map(toSponsor);
}

type Invalid = { ok: false; reason: "invalid"; field: string };

function validate(input: SponsorInput): Invalid | { ok: true; name: string; website: string | null } {
	const name = text(input.name, "name", SPONSOR_LIMITS.name);
	if (!name.ok) return name;
	const website = text(input.website, "website", SPONSOR_LIMITS.website, true);
	if (!website.ok) return website;
	if (website.value !== null && !isWebAddress(website.value)) return { ok: false, reason: "invalid", field: "website" };
	return { ok: true, name: name.value!, website: website.value };
}

function isWebAddress(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:";
	} catch {
		return false;
	}
}

/** A file input left empty posts a zero-byte file: that means "no new logo". */
const hasFile = (logo: Blob | null): logo is Blob => logo !== null && logo.size > 0;

/** Checks the fields and the logo, then stores the logo (one KV write) before the row. */
async function prepare(store: SponsorStore, input: SponsorInput, logo: Blob | null) {
	const valid = validate(input);
	if (!valid.ok) return valid;
	if (!hasFile(logo)) return { ...valid, logoKey: null };
	const checked = await checkLogo(logo);
	if (!checked.ok) return { ok: false as const, reason: "invalid" as const, field: "logo" };
	return { ...valid, logoKey: await storeLogo(store.media, checked) };
}

export async function addSponsor(store: SponsorStore, input: SponsorInput, logo: Blob | null, now: number): Promise<ContentChange> {
	const p = await prepare(store, input, logo);
	if (!p.ok) return p;
	const row = await store.db
		.prepare(
			`INSERT INTO sponsors (name, website, logo_key, position, created_at, updated_at)
			 SELECT ?1, ?2, ?3, ${NEXT_POSITION("sponsors")}, ?4, ?4 RETURNING id`,
		)
		.bind(p.name, p.website, p.logoKey, now)
		.first<{ id: number }>();
	return { ok: true, id: row!.id };
}

export async function updateSponsor(
	store: SponsorStore,
	id: number,
	input: SponsorInput,
	logo: Blob | null,
	now: number,
): Promise<ContentChange> {
	const current = await store.db.prepare("SELECT logo_key FROM sponsors WHERE id = ?1").bind(id).first<{ logo_key: string | null }>();
	if (current === null) return { ok: false, reason: "not-found" };
	const p = await prepare(store, input, logo);
	if (!p.ok) return p;

	const replacing = p.logoKey !== null || input.removeLogo === true;
	const logoKey = replacing ? p.logoKey : current.logo_key;
	const result = await store.db
		.prepare("UPDATE sponsors SET name = ?1, website = ?2, logo_key = ?3, updated_at = ?4 WHERE id = ?5")
		.bind(p.name, p.website, logoKey, now, id)
		.run();
	if (replacing) await deleteLogo(store.media, current.logo_key);
	return changed(result, id);
}

export async function removeSponsor(store: SponsorStore, id: number): Promise<ContentChange> {
	const row = await store.db.prepare("DELETE FROM sponsors WHERE id = ?1 RETURNING logo_key").bind(id).first<{ logo_key: string | null }>();
	if (row === null) return { ok: false, reason: "not-found" };
	await deleteLogo(store.media, row.logo_key);
	return { ok: true, id };
}

export const moveSponsor = (db: D1Database, id: number, direction: Direction) => move(db, "sponsors", id, direction);
