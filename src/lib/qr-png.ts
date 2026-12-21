import { encode } from "uqr";

/**
 * The QR code for `text` as a black-on-white PNG, for the inline image in a
 * Ticket email (Gmail strips `data:` URIs and SVG, so email needs a raster
 * attached by `cid:`). ECC M and a 4-module quiet zone, as on the Ticket page.
 *
 * Built for the 10 ms CPU limit of a Workers Free cron run (measured in
 * `outbox-impl.md`):
 * - A fixed mask pattern. Any of the eight masks is valid QR and every reader
 *   tries all of them; letting `uqr` score all eight costs about 9 ms on a
 *   cold isolate, a fixed one about 2 ms.
 * - One bit per pixel and stored (uncompressed) deflate blocks: a Ticket QR
 *   is about 8 KB raw, so compression would save bytes nobody needs at a
 *   CPU cost the budget does need.
 */
export function qrPng(text: string, scale = 6): Uint8Array {
	const { size, data } = encode(text, { ecc: "M", border: 4, maskPattern: QR_MASK });
	const width = size * scale;
	const stride = Math.ceil(width / 8) + 1;
	// Each scanline is filter byte 0, then one bit per pixel, 1 = white. The
	// first scanline of each module row is drawn, the other `scale - 1` copied.
	const raw = new Uint8Array(stride * width);
	for (let my = 0; my < size; my++) {
		const row = data[my];
		const first = my * scale * stride;
		let x = 0;
		for (let mx = 0; mx < size; mx++) {
			if (row[mx]) {
				x += scale;
				continue;
			}
			for (const end = x + scale; x < end; x++) raw[first + 1 + (x >> 3)] |= 0x80 >> (x & 7);
		}
		for (let copy = 1; copy < scale; copy++) raw.copyWithin(first + copy * stride, first, first + stride);
	}
	const idat = storedZlib(raw);
	const ihdr = new Uint8Array(13);
	const view = new DataView(ihdr.buffer);
	view.setUint32(0, width);
	view.setUint32(4, width);
	ihdr[8] = 1; // bit depth
	ihdr[9] = 0; // greyscale
	return concat(PNG_SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array()));
}

/** Base64, for an email attachment's `content`. */
export function toBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

const QR_MASK = 0;

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** A zlib stream (RFC 1950) of stored deflate blocks (RFC 1951, BTYPE 00). */
function storedZlib(data: Uint8Array): Uint8Array {
	const MAX = 0xffff;
	const blocks = Math.max(1, Math.ceil(data.length / MAX));
	const out = new Uint8Array(2 + blocks * 5 + data.length + 4);
	const view = new DataView(out.buffer);
	out[0] = 0x78; // deflate, 32 KB window
	out[1] = 0x01; // no dictionary, fastest; (0x78 << 8 | 0x01) % 31 === 0
	let at = 2;
	for (let i = 0; i < blocks; i++) {
		const part = data.subarray(i * MAX, (i + 1) * MAX);
		out[at] = i === blocks - 1 ? 1 : 0; // BFINAL, BTYPE 00
		view.setUint16(at + 1, part.length, true);
		view.setUint16(at + 3, ~part.length & 0xffff, true);
		out.set(part, at + 5);
		at += 5 + part.length;
	}
	view.setUint32(at, adler32(data));
	return out;
}

function adler32(data: Uint8Array): number {
	let a = 1;
	let b = 0;
	// 5552 is the most bytes that can be summed before b can overflow 2^32.
	for (let start = 0; start < data.length; start += 5552) {
		const end = Math.min(start + 5552, data.length);
		for (let i = start; i < end; i++) {
			a += data[i];
			b += a;
		}
		a %= 65521;
		b %= 65521;
	}
	return ((b << 16) | a) >>> 0;
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + body.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, body.length);
	out.set(new TextEncoder().encode(type), 4);
	out.set(body, 8);
	view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
	return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}
