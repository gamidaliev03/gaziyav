// U²-Netp, Xuebin Qin et al. (Apache-2.0). The rembg v0.0.0 ONNX export, unchanged.
// https://github.com/xuebinqin/U-2-Net/issues/208#issuecomment-847883906
// https://huggingface.co/nfa04/u2netp-onnx/blob/8e72726f035efc3d1918c96b020d536f2b69ba0c/LICENSE
export const CUTOUT_MODEL_BYTES = 4_574_861;
import { studioUrl } from "@/creation/samples";
const SHA256 = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8";
export const SIDE = 320;
const PLANE = SIDE * SIDE;

async function verified(bytes: Uint8Array<ArrayBuffer>) {
	if (bytes.length !== CUTOUT_MODEL_BYTES) return false;
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("") === SHA256;
}

// Private browsing can disable Cache Storage. In that case reuse verified weights for this tab.
let tabWeights: Uint8Array<ArrayBuffer> | undefined;

export async function loadWeights(signal: AbortSignal, report: (fraction: number) => void) {
	signal.throwIfAborted();
	if (tabWeights) return tabWeights;
	const MODEL_URL = new URL(studioUrl("u2netp.onnx"),document.baseURI).href;
	const cache = await globalThis.caches?.open("gaziyav-cutout").catch(() => undefined);
	const saved = await cache?.match(MODEL_URL).catch(() => undefined);
	if (saved) {
		const buffer = await saved.arrayBuffer().catch(() => undefined);
		if (buffer) {
			const bytes = new Uint8Array(buffer);
			if (await verified(bytes)) return bytes;
		}
		await cache?.delete(MODEL_URL).catch(() => {});
	}

	signal.throwIfAborted();
	const response = await fetch(MODEL_URL, { signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
	if (!response.ok || !response.body) throw new Error("Could not download the background removal model.");
	const reader = response.body.getReader();
	const bytes = new Uint8Array(CUTOUT_MODEL_BYTES);
	let count = 0;
	let lastReport = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (count + value.length > bytes.length) {
			await reader.cancel();
			throw new Error("Unexpected background removal model size.");
		}
		bytes.set(value, count);
		count += value.length;
		if (count < bytes.length && count - lastReport >= bytes.length / 50) {
			lastReport = count;
			report(count / bytes.length);
		}
	}
	if (!(await verified(bytes))) throw new Error("The background removal model failed verification.");
	signal.throwIfAborted();
	const stored = await cache?.put(MODEL_URL, new Response(bytes)).then(() => true, () => false);
	if (!stored) tabWeights = bytes;
	return bytes;
}

// Antialias only the 320 px model input. WebKit lacks canvas.filter. A separable
// Gaussian suppresses texture mistaken for holes in the subject without blurring the output.
function smoothPreview(rgba: Uint8ClampedArray) {
	const weights = [1, 4, 11, 20, 24, 20, 11, 4, 1];
	const tmp = new Uint8ClampedArray(rgba.length);
	for (const horizontal of [true, false]) {
		const input = horizontal ? rgba : tmp;
		const output = horizontal ? tmp : rgba;
		const stride = horizontal ? 4 : SIDE * 4;
		for (let i = 0; i < PLANE; i++) {
			const pos = horizontal ? i % SIDE : Math.floor(i / SIDE);
			for (let channel = 0; channel < 3; channel++) {
				const index = i * 4 + channel;
				let sum = 0;
				for (let offset = -4; offset <= 4; offset++) {
					const sample = Math.max(-pos, Math.min(SIDE - 1 - pos, offset));
					sum += input[index + sample * stride] * weights[offset + 4];
				}
				output[index] = sum / 96;
			}
		}
	}
}

// Match rembg's U²-Netp preprocessor: max RGB intensity, ImageNet normalization, planar RGB.
export function modelInput(rgba: Uint8ClampedArray) {
	smoothPreview(rgba);
	const rgb = new Float32Array(3 * PLANE);
	let peak = 1;
	for (let i = 0; i < rgba.length; i += 4) peak = Math.max(peak, rgba[i], rgba[i + 1], rgba[i + 2]);
	for (let i = 0; i < PLANE; i++) {
		rgb[i] = (rgba[4 * i] / peak - 0.485) / 0.229;
		rgb[PLANE + i] = (rgba[4 * i + 1] / peak - 0.456) / 0.224;
		rgb[2 * PLANE + i] = (rgba[4 * i + 2] / peak - 0.406) / 0.225;
	}
	return rgb;
}

export function alphaMask(scores: Float32Array) {
	let min = 1;
	let max = 0;
	for (const score of scores) {
		min = Math.min(min, score);
		max = Math.max(max, score);
	}
	// Do not stretch a nearly flat prediction into a noisy foreground.
	if (scores.length !== PLANE || !Number.isFinite(max - min) || max - min <= 0.05) throw new Error("No distinct subject found in this photo.");
	const alpha = new Uint8ClampedArray(PLANE);
	// Suppress faint background haze without a hard threshold on hair or fine edges.
	for (let i = 0; i < PLANE; i++) {
		const value = (scores[i] - min) / (max - min);
		alpha[i] = ((value - 0.025) / 0.925) * 255;
	}
	return alpha;
}
