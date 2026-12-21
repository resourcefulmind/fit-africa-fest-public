/**
 * The Door's QR scanner: the back camera, read by the browser's own
 * `BarcodeDetector` where it has one (Chrome on Android) and by the bundled
 * `jsQR` otherwise (iPhones). Browser only.
 */

type Decode = (source: HTMLVideoElement, canvas: HTMLCanvasElement) => Promise<string | null>;

interface Detector {
	detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

declare global {
	interface Window {
		BarcodeDetector?: { new (options: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };
	}
}

// Frames are read at up to this width: enough for a phone screen held up to
// the camera, and small enough for jsQR to keep up on an older phone.
const READ_WIDTH = 640;
const EVERY_MS = 150;

let decoder: Promise<Decode> | null = null;

/** Picks the decoder once, loading `jsQR` only on a phone without `BarcodeDetector`. */
export function loadDecoder(): Promise<Decode> {
	decoder ??= (async () => {
		const Native = window.BarcodeDetector;
		if (Native && (await Native.getSupportedFormats().catch((): string[] => [])).includes("qr_code")) {
			const detector = new Native({ formats: ["qr_code"] });
			return async (video) => (await detector.detect(video))[0]?.rawValue ?? null;
		}
		const { default: jsQR } = await import("jsqr");
		return async (video, canvas) => {
			const scale = Math.min(1, READ_WIDTH / video.videoWidth);
			canvas.width = Math.round(video.videoWidth * scale);
			canvas.height = Math.round(video.videoHeight * scale);
			const context = canvas.getContext("2d", { willReadFrequently: true })!;
			context.drawImage(video, 0, 0, canvas.width, canvas.height);
			const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
			return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data ?? null;
		};
	})();
	return decoder;
}

/** A running camera: `pause` while a result is on screen, `stop` to let the camera go. */
export interface Scanner {
	pause(): void;
	resume(): void;
	stop(): void;
}

/** Starts the back camera in `video` and calls `onCode` with the text of each QR it reads. */
export async function startScanner(video: HTMLVideoElement, onCode: (text: string) => void): Promise<Scanner> {
	const decode = await loadDecoder();
	const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
	video.srcObject = stream;
	video.setAttribute("playsinline", "");
	video.muted = true;
	await video.play();

	const canvas = document.createElement("canvas");
	let paused = false;
	let stopped = false;
	const tick = async () => {
		if (stopped) return;
		if (!paused && video.readyState >= video.HAVE_ENOUGH_DATA) {
			const text = await decode(video, canvas).catch(() => null);
			if (text && !paused && !stopped) {
				paused = true;
				onCode(text);
			}
		}
		setTimeout(tick, EVERY_MS);
	};
	void tick();

	return {
		pause: () => void (paused = true),
		resume: () => void (paused = false),
		stop: () => {
			stopped = true;
			for (const track of stream.getTracks()) track.stop();
			video.srcObject = null;
		},
	};
}
