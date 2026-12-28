// Import proxies through the app's local server (ffmpeg / sips). Used when the
// editor can't decode a file itself: iPhone HEVC/HDR, ProRes, HEIC photos,
// MKV/AVI/MTS containers, Opus/WMA audio…
import type { MediaProbe } from "@/media/probe";
import { DEMO } from "@/demo/flag";
import { engineImportOnNow } from "./import-engine";
import type { MediaType } from "@/media/types";

const BASE = "/api/studio";

/** Extensions we always convert before import (the editor can't use them directly). */
const ALWAYS_CONVERT: Record<string, MediaType> = {
	heic: "image",
	heif: "image",
	tif: "image",
	tiff: "image",
	dng: "image",
	mkv: "video",
	avi: "video",
	wmv: "video",
	flv: "video",
	mts: "video",
	m2ts: "video",
	"3gp": "video",
	mpg: "video",
	mpeg: "video",
	vob: "video",
	wma: "audio",
	amr: "audio",
	aiff: "audio",
	aif: "audio",
};

/** Extensions the importer recognises even when the OS reports no MIME type. */
const EXTENSION_TYPES: Record<string, MediaType> = {
	...ALWAYS_CONVERT,
	mp4: "video",
	m4v: "video",
	mov: "video",
	webm: "video",
	jpg: "image",
	jpeg: "image",
	png: "image",
	gif: "image",
	webp: "image",
	avif: "image",
	bmp: "image",
	mp3: "audio",
	m4a: "audio",
	wav: "audio",
	aac: "audio",
	ogg: "audio",
	oga: "audio",
	opus: "audio",
	flac: "audio",
};

/** Extensions the file picker lists besides image/*, video/*, audio/* (macOS doesn't file these under audio/*). */
export const CONVERTIBLE_ACCEPT = [...Object.keys(ALWAYS_CONVERT), "opus"]
	.map((ext) => `.${ext}`)
	.join(",");

function extensionOf(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Broadcast / camera containers (engine plan E5): MXF (DNxHR, XAVC-I, AVC-Intra, MPEG-2), HDV .m2t, DV — only with
 * the new import path on (media/import-engine.ts); 1.0.73 did not take them. */
const ENGINE_CONVERT: Record<string, MediaType> = { mxf: "video", m2t: "video", dv: "video" };
const engineType = (name: string): MediaType | null => (engineImportOnNow() ? (ENGINE_CONVERT[extensionOf(name)] ?? null) : null);

export function mediaTypeFromExtension(name: string): MediaType | null {
	return EXTENSION_TYPES[extensionOf(name)] ?? engineType(name);
}

export function mustConvertBeforeImport(file: File): MediaType | null {
	return ALWAYS_CONVERT[extensionOf(file.name)] ?? engineType(file.name);
}

export class ConvertUnavailableError extends Error {}

interface ConvertJob {
	id: string;
	status: "running" | "done" | "failed" | "cancelled";
	error?: string;
	stages: Array<{ progress?: number }>;
	result?: { fileId: string; name: string; mime: string; probe?: MediaProbe };
}

async function readError(res: Response, fallback: string): Promise<string> {
	const data = await res.json().catch(() => null);
	return (data && typeof data.error === "string" && data.error) || fallback;
}

const cancelled = () => new DOMException("Cancelled", "AbortError");

function waitForPoll(signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return Promise.reject(cancelled());
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, 500);
		const onAbort = () => { clearTimeout(timer); reject(cancelled()); };
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function upload(
	file: File,
	kind: MediaType | "repair" | "still" | "editing",
	onProgress: (value: number) => void,
	signal?: AbortSignal,
): Promise<ConvertJob> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) { reject(cancelled()); return; }
		const xhr = new XMLHttpRequest();
		const onAbort = () => xhr.abort();
		const cleanup = () => signal?.removeEventListener("abort", onAbort);
		xhr.open(
			"POST",
			`${BASE}/convert?name=${encodeURIComponent(file.name)}&kind=${kind}`,
		);
		xhr.setRequestHeader("X-Studio", "1");
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable) onProgress(event.loaded / event.total);
		};
		xhr.onload = () => {
			cleanup();
			let data: (ConvertJob & { error?: string }) | null = null;
			try {
				data = JSON.parse(xhr.responseText);
			} catch {}
			if (xhr.status >= 200 && xhr.status < 300 && data?.id) {
				resolve(data);
			} else if (xhr.status === 404 || xhr.status === 0) {
				reject(new ConvertUnavailableError("File conversion isn't available here."));
			} else {
				reject(new Error(data?.error || "Couldn't send the file for conversion."));
			}
		};
		xhr.onerror = () => {
			cleanup();
			reject(new ConvertUnavailableError("The app's local server isn't responding. Restart the app and try again."));
		};
		xhr.onabort = () => { cleanup(); reject(cancelled()); };
		signal?.addEventListener("abort", onAbort, { once: true });
		try { xhr.send(file); } catch (error) { cleanup(); reject(error); }
	});
}

/**
 * Converts `file` on the local server into something the editor can decode.
 * `repair`: a video cut off midway is copied up to where its data ends (no re-encode when possible).
 * Progress: 0–0.2 upload, 0.2–0.95 conversion, 0.95–1 download.
 */
export async function convertForImport({
	file,
	kind,
	repair = false,
	still = false,
	editing = false,
	onProgress,
	onProbe,
	signal,
}: {
	file: File;
	kind: MediaType;
	repair?: boolean;
	/** An editing copy (preview only; the export renders from the original): made lighter than an export source. */
	editing?: boolean;
	/** A photo made into a still clip (AI avatar → Photo to avatar). */
	still?: boolean;
	onProgress?: (value: number) => void;
	/** The source's import probe the server made for the conversion (codec, bits, colour, tracks…). */
	onProbe?: (probe: MediaProbe) => void;
	signal?: AbortSignal;
}): Promise<File> {
	if (DEMO) throw new ConvertUnavailableError("File conversion isn't available here.");
	const report = (value: number) => onProgress?.(Math.max(0, Math.min(1, value)));
	let job = await upload(file, still ? "still" : repair && kind === "video" ? "repair" : editing && kind === "video" ? "editing" : kind, (v) => report(v * 0.2), signal);

	// Stop both the caller's pending read and the local converter when Cancel
	// (or an export taking priority) arrives in the delay or the status fetch.
	try {
		while (job.status === "running") {
			await waitForPoll(signal);
			if (signal?.aborted) throw cancelled();
			const res = await fetch(`${BASE}/jobs/${job.id}`, { headers: { "X-Studio": "1" }, signal });
			if (!res.ok) throw new Error(await readError(res, "Lost track of the conversion. Try importing again."));
			job = (await res.json()) as ConvertJob;
			report(0.2 + (job.stages[0]?.progress ?? 0) * 0.75);
		}
	} catch (error) {
		if (signal?.aborted && job.status === "running") {
			void fetch(`${BASE}/jobs/${job.id}`, { method: "DELETE", headers: { "X-Studio": "1" } }).catch(() => {});
			throw cancelled();
		}
		throw error;
	}

	if (job.status !== "done" || !job.result) {
		throw new Error(job.error || "Couldn't convert the file.");
	}

	const { fileId, name, mime, probe } = job.result;
	try {
		if (signal?.aborted) throw cancelled();
		if (probe) onProbe?.(probe);
		const res = await fetch(`${BASE}/file/${fileId}`, { signal });
		if (!res.ok) throw new Error(await readError(res, "Couldn't read the converted file."));
		const blob = await res.blob();
		report(1);
		return new File([blob], name, { type: mime, lastModified: file.lastModified });
	} finally {
		void fetch(`${BASE}/file/${fileId}`, { method: "DELETE", headers: { "X-Studio": "1" } }).catch(() => {});
	}
}
