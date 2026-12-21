/**
 * Sponsor logos in the MEDIA KV namespace (spec: Decisions > Media). Every
 * upload is one KV write under a new random key, so a replaced logo gets a
 * new URL that browsers may cache for ever, and the free plan's 1,000 writes
 * a day are never at risk from Admin edits.
 */

export const LOGO_MAX_BYTES = 512 * 1024;

export type LogoType = "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";

const PREFIX = "logo/";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The URL a stored logo is served from (`src/pages/media/logos/[id].ts`). */
export const logoUrl = (key: string) => `/media/logos/${key.slice(PREFIX.length)}`;

/** The type the bytes really are, ignoring what the browser claimed; null when not a supported image. */
export function sniffLogo(bytes: Uint8Array): LogoType | null {
	const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
	if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
	if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
	if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
	const head = new TextDecoder().decode(bytes.subarray(0, 2048)).replace(/^﻿/, "");
	if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) return "image/svg+xml";
	return null;
}

export type LogoCheck = { ok: true; bytes: Uint8Array; type: LogoType } | { ok: false };

/** Reads an uploaded file and checks it is a supported image within the size limit. */
export async function checkLogo(file: Blob): Promise<LogoCheck> {
	if (file.size === 0 || file.size > LOGO_MAX_BYTES) return { ok: false };
	const bytes = new Uint8Array(await file.arrayBuffer());
	const type = sniffLogo(bytes);
	return type ? { ok: true, bytes, type } : { ok: false };
}

/** Stores a checked logo under a new key and returns the key. One KV write. */
export async function storeLogo(media: KVNamespace, logo: { bytes: Uint8Array; type: LogoType }): Promise<string> {
	const key = `${PREFIX}${crypto.randomUUID()}`;
	await media.put(key, logo.bytes, { metadata: { type: logo.type } });
	return key;
}

export async function deleteLogo(media: KVNamespace, key: string | null): Promise<void> {
	if (key) await media.delete(key);
}

/** The logo served at `/media/logos/<id>`, or null for an unknown or malformed id. */
export async function readLogo(media: KVNamespace, id: string): Promise<{ body: ArrayBuffer; type: LogoType } | null> {
	if (!ID.test(id)) return null;
	const { value, metadata } = await media.getWithMetadata<{ type: LogoType }>(`${PREFIX}${id}`, "arrayBuffer");
	if (value === null || !metadata?.type) return null;
	return { body: value, type: metadata.type };
}
