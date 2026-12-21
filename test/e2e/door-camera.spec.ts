import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { encode } from "uqr";
import { localSql, newCode, signInAsDoorStaff, ticketsSql } from "./door-seed";

// The Door's camera (#18): Chrome's fake camera plays a frame showing a
// Ticket's QR, and the page reads it with the bundled jsQR decoder, the one
// iPhones use, since `BarcodeDetector` is taken away first. The frame is
// written when this file loads, before the browser starts, so each worker
// gets its own code. It runs in its own Playwright project (playwright.config.ts).

const code = newCode();
const video = path.join(tmpdir(), `faf-door-qr-${process.pid}.y4m`);
writeFileSync(video, y4m(`https://fitafricafest.com/t/${code}`));

test.use({
	launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`] },
	permissions: ["camera"],
});

test("the camera reads a Ticket's QR with the bundled decoder and checks the Guest in", async ({ page, context, baseURL }) => {
	await signInAsDoorStaff(context, baseURL!);
	localSql(ticketsSql({ name: "Ada Camera", code }));
	await page.addInitScript(() => delete (window as { BarcodeDetector?: unknown }).BarcodeDetector);
	await page.clock.setFixedTime(new Date("2026-12-05T21:00:00+01:00"));

	const decoder = page.waitForResponse((response) => /\/_astro\/.*jsqr/i.test(response.url()));
	await page.goto("/door");
	await expect(page.getByRole("status")).toContainText("Door list:");
	expect((await decoder).status()).toBe(200);
	await page.getByRole("button", { name: "Scan a QR code" }).click();

	const result = page.getByRole("alertdialog");
	await expect(result).toBeVisible({ timeout: 15_000 });
	await expect(result).toHaveAttribute("data-tone", "guest");
	await expect(result).toContainText("Ada Camera");
	await expect(result).toContainText("Neon wristband");
});

/** Two frames of 640 by 480 4:2:0 video, black QR modules on white, for Chrome's fake camera. */
function y4m(text: string): Buffer {
	const width = 640;
	const height = 480;
	const qr = encode(text, { ecc: "M", border: 4 });
	const scale = Math.floor(Math.min(width, height) / qr.size);
	const left = Math.floor((width - qr.size * scale) / 2);
	const top = Math.floor((height - qr.size * scale) / 2);
	const luma = Buffer.alloc(width * height, 235);
	for (let y = 0; y < qr.size * scale; y++) {
		for (let x = 0; x < qr.size * scale; x++) {
			if (qr.data[Math.floor(y / scale)][Math.floor(x / scale)]) luma[(top + y) * width + left + x] = 16;
		}
	}
	const chroma = Buffer.alloc((width / 2) * (height / 2) * 2, 128);
	const frame = Buffer.concat([Buffer.from("FRAME\n"), luma, chroma]);
	return Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]);
}
