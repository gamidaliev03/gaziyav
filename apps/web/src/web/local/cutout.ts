import { DEMO } from "@/demo/flag";
import { loadWeights, SIDE } from "./cutout-model";
import type { CutoutReply, CutoutRequest } from "./cutout-worker";

export { CUTOUT_MODEL_BYTES } from "./cutout-model";

export const PHOTO_LIMITS = { count: 8, mb: 24, total: 64, mp: 24 };
export const PHOTO_TYPES = "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,image/bmp";
type PhotoIssue = "photo" | "pixels" | "subject" | "encode";
export type PhotoResult = { png: File } | { problem: PhotoIssue };
export type PhotoStage = "read" | "model" | "cut" | "encode";
type Options = { signal: AbortSignal; progress: (fraction: number, stage: PhotoStage) => void };

export function photoProblem(files: File[]): "limit" | "photo" | undefined {
	if (!files.length || files.length > PHOTO_LIMITS.count || files.some(file => file.size > PHOTO_LIMITS.mb * 1e6)
		|| files.reduce((sum, file) => sum + file.size, 0) > PHOTO_LIMITS.total * 1e6) return "limit";
	if (files.some(file => !file.size || !(file.type ? PHOTO_TYPES.split(",").includes(file.type.toLowerCase())
		: /\.(jpe?g|png|webp|avif|heic|heif|bmp)$/i.test(file.name)))) return "photo";
}

export function pngNames(files: File[]) {
	const used = new Set<string>();
	return files.map(file => {
		const stem = file.name.replace(/\.[^.]+$/, "").trim() || "Cutout";
		let name = stem + ".png";
		for (let n = 2; used.has(name.toLowerCase()); n++) name = stem + " (" + n + ").png";
		used.add(name.toLowerCase());
		return name;
	});
}

function canvas2D(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("encode");
	return context;
}

// Only the 320 px preview crosses the thread boundary. Keep original alpha.
async function render(source: ImageBitmap, infer: (pixels: Uint8ClampedArray) => Promise<Uint8ClampedArray>, signal: AbortSignal) {
	const small = canvas2D(SIDE, SIDE);
	let out: CanvasRenderingContext2D | undefined;
	try {
		small.drawImage(source, 0, 0, SIDE, SIDE);
		const alpha = await infer(small.getImageData(0, 0, SIDE, SIDE).data);
		signal.throwIfAborted();
		const mask = small.createImageData(SIDE, SIDE);
		for (let i = 0; i < alpha.length; i++) mask.data[i * 4 + 3] = alpha[i];
		small.putImageData(mask, 0, 0);
		const { width: w, height: h } = source;
		const scale = Math.min(1, 4096 / Math.max(w, h), Math.sqrt(12_582_912 / (w * h)));
		const width = Math.max(1, Math.round(w * scale));
		const height = Math.max(1, Math.round(h * scale));
		out = canvas2D(width, height);
		out.drawImage(source, 0, 0, width, height);
		source.close();
		out.globalCompositeOperation = "destination-in";
		out.imageSmoothingQuality = "high";
		out.drawImage(small.canvas, 0, 0, width, height);
		const canvas = out.canvas;
		const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
		signal.throwIfAborted();
		if (!png) throw new Error("encode");
		return png;
	} finally {
		small.canvas.width = 0;
		if (out) out.canvas.width = 0;
	}
}

/** One model and one decoded photo at a time. A bad photo does not discard its neighbours. */
export async function cutoutPhotos(files: File[], { signal, progress }: Options): Promise<PhotoResult[]> {
	signal.throwIfAborted();
	const issue = photoProblem(files);
	if (issue) throw new Error(issue);
	const names = pngNames(files);
	const results: PhotoResult[] = [];
	let worker: Worker | undefined;
	const stage = (name: PhotoStage) => {
		progress(results.length / files.length, name);
		signal.throwIfAborted();
	};
	async function infer(pixels: Uint8ClampedArray) {
		let init: CutoutRequest["init"];
		if (!worker) {
			stage("model");
			const weights = await loadWeights(signal, () => signal.throwIfAborted());
			signal.throwIfAborted();
			init = { weights, wasmBase: new URL(DEMO ? "ort/" : "/ort/", document.baseURI).href };
			worker = new Worker(new URL("./cutout-worker.ts", import.meta.url), { type: "module" });
		} else stage("cut");
		const current = worker;
		let abort: (() => void) | undefined;
		try {
			const mask = await new Promise<Uint8ClampedArray>((resolve, reject) => {
				abort = () => reject(signal.reason);
				signal.addEventListener("abort", abort, { once: true });
				current.onerror = current.onmessageerror = () => reject(new Error("model"));
				current.onmessage = ({ data }: MessageEvent<CutoutReply>) => {
					if (signal.aborted) return;
					if ("ready" in data) progress(results.length / files.length, "cut");
					else if ("error" in data) reject(new Error(data.error));
					else resolve(data.mask);
				};
				current.postMessage({ pixels, init } satisfies CutoutRequest, [pixels.buffer]);
			});
			stage("encode");
			return mask;
		} finally {
			if (abort) signal.removeEventListener("abort", abort);
			current.onmessage = null;
		}
	}
	try {
		for (const [i, file] of files.entries()) {
			stage("read");
			const source = await createImageBitmap(file).catch(() => null);
			try {
				signal.throwIfAborted();
				if (!source) results.push({ problem: "photo" });
				else if (source.width * source.height > PHOTO_LIMITS.mp * 1e6) results.push({ problem: "pixels" });
				else {
					const png = await render(source, infer, signal);
					results.push({ png: new File([png], names[i], { type: "image/png" }) });
				}
			} catch (error) {
				signal.throwIfAborted();
				if (!(error instanceof Error) || (error.message !== "subject" && error.message !== "encode")) throw error;
				results.push({ problem: error.message });
			} finally {
				source?.close();
			}
		}
		progress(1, "encode");
		signal.throwIfAborted();
		return results;
	} finally {
		worker?.terminate();
	}
}

export async function cutoutLocal(file: File, options: Options): Promise<Blob> {
	const [result] = await cutoutPhotos([file], options);
	if ("problem" in result) throw new Error(result.problem);
	return result.png;
}
