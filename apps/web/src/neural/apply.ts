// Effects → AI on the selected clips. Each clip's media is processed on this Mac by the app's server
// (`neuralfx`: Vision / Core Image / MetalFX, VideoToolbox), the result is added to Media (Results) and the
// clip is pointed at it in ONE undo step. The original media stays in the project; ⌘Z or "Use original"
// (Properties → Effects) brings it back. Progress, ETA and Cancel are in the job center.
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { DEMO } from "@/demo/flag";
import { BatchCommand, Command } from "@/commands";
import { createElementSelectionResult } from "@/commands/base-command";
import { DeleteElementsCommand, InsertElementCommand, UpdateElementsCommand } from "@/commands/timeline";
import { jobCenter } from "@/jobs/store";
import { t } from "@/i18n";
import { type ModelId, requireModel, useOndeviceStore } from "@/ondevice/client";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { sourceShiftedTrackers } from "@/motion/follow";
import { isStabilizeLevel, REVERSE_EFFECT, STABILIZE_EFFECT, withBakedMotion, type StabilizeLevel } from "@/motion/stabilization";
import type { ParamValues } from "@/params";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import { storageService } from "@/services/storage/service";
import type { NeuralAssetInfo } from "@/services/storage/types";
import type { ImageElement, TimelineElement, UploadAudioElement, VideoElement } from "@/timeline";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTimeFromSeconds, mediaTimeToSeconds, TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import {
	describe,
	effectFor,
	FAMILIES,
	helperOptions,
	type NeuralEffect,
	type NeuralFamily,
	type NeuralFamilyId,
	neuralEffect,
	QUALITY_GROUP,
	qualityFactor,
	qualityRequest,
} from "./catalog";
import { trackExportQuality } from "./pending";

const BASE = "/api/studio";
/** Bump when the helper's output changes, so old cached results aren't reused. */
const VERSION = "neuralfx-1";

const sec = (t: MediaTime | undefined) => (t == null ? 0 : mediaTimeToSeconds({ time: t }));
const mt = (seconds: number) => mediaTimeFromSeconds({ seconds: Math.max(0, seconds) });
const sourceSpan = (element: VideoElement | UploadAudioElement) =>
	getSourceTimeAtClipTime({ clipTime: element.duration, retime: element.retime, duration: element.duration }) / TICKS_PER_SECOND;

interface Target {
	trackId: string;
	/** A video clip, or (for the tools on sound) an audio clip of an imported file. */
	element: VideoElement | UploadAudioElement;
	asset: MediaAsset;
}

interface AiRunOptions {
	onJob?: (id: string) => void;
	/** The caller computes a replacement chain off the timeline, then commits its final clip patch. */
	detached?: boolean;
}

interface AiRunOutcome {
	result: MediaAsset;
	patch: AiClipPatch;
	music?: MediaAsset;
	qualityWork?: Promise<void>;
}

type AiInput = VideoElement | ImageElement | UploadAudioElement;
type AiClipPatch = Pick<Partial<VideoElement>, "mediaId" | "aiOff" | "trimStart" | "trimEnd" | "sourceDuration" | "name" | "params" | "reversed">;

type AiStepRebuilder = (args: {
	editor: EditorCore;
	trackId: string;
	element: AiInput;
	asset: MediaAsset;
	step: MediaAsset;
}) => Promise<AiRunOutcome | null>;

/** Clips a family can work on: the video effects and Retouch on video, the sound tools on video with sound and audio files. */
function isEffectClip(element: TimelineElement | undefined): element is AiInput {
	return element?.type === "video" || element?.type === "image" || (element?.type === "audio" && element.sourceType === "upload");
}

function canRun(family: NeuralFamily, element: TimelineElement | undefined): element is VideoElement | UploadAudioElement {
	if (element?.type === "video") return true;
	return family.tool === "audio" && element?.type === "audio" && element.sourceType === "upload";
}

interface ServerResult {
	key: string;
	cached: boolean;
	width: number;
	height: number;
	frames: number;
	seconds: number;
	fps: number;
	engine: string;
	alpha: boolean;
}

interface ServerJob {
	id: string;
	status: "running" | "done" | "failed" | "cancelled";
	error?: string;
	result?: ServerResult;
	stages: Array<{ progress?: number; detail?: string; title: string }>;
}

class Cancelled extends Error {}

function selectedVideoClips(editor: EditorCore): { targets: Target[]; skipped: number } {
	const assets = editor.media.getAssets();
	const picked = editor.timeline.getElementsWithTracks({ elements: editor.selection.getSelectedElements() });
	const targets: Target[] = [];
	let skipped = 0;
	for (const { track, element } of picked) {
		const asset = element.type === "video" ? assets.find((a) => a.id === element.mediaId) : undefined;
		if (element.type === "video" && asset?.file) targets.push({ trackId: track.id, element, asset });
		else skipped++;
	}
	return { targets, skipped };
}

/** Applies an AI effect tile (its family's settings + the tile's preset) to every selected video clip. */
export function applyNeuralEffect(effectId: string, values: ParamValues): number {
	const effect = neuralEffect(effectId);
	if (!effect) return 0;
	const editor = EditorCore.getInstance();
	const { targets, skipped } = selectedVideoClips(editor);
	if (targets.length === 0) {
		toast.error(
			skipped > 0 ? `${effect.name} works on video clips` : `Select a video clip on the timeline, then double-click ${effect.name}`,
		);
		return 0;
	}
	const merged = { ...values, ...(effect.preset ?? {}) };
	for (const target of targets) void applyVideoEffect(editor, target, effect, merged);
	return targets.length;
}

/** The inspector's Apply / Re-run (and the Retouch and Audio tools): one clip, a family and its settings. */
export function applyToClip(trackId: string, elementId: string, family: NeuralFamilyId, values: ParamValues): boolean {
	return startClipEffect(trackId, elementId, family, values) !== null;
}

/** Same action as the inspector. Its actual completion and job ids let a chat command wait/cancel only its own work. */
export function startClipEffect(trackId: string, elementId: string, family: NeuralFamilyId, values: ParamValues, onJob?: (id: string) => void): Promise<unknown> | null {
	const editor = EditorCore.getInstance();
	const element = findElement(editor, trackId, elementId);
	if (family === "quality" && !qualityRequest(values)) return null;
	if (family === "quality" && element?.type === "image") {
		const asset = editor.media.getAssets().find((a) => a.id === element.mediaId);
		return asset?.file ? applyPhotoEffect(editor, trackId, element, asset, family, values, onJob) : null;
	}
	if (!canRun(FAMILIES[family], element)) return null;
	const asset = editor.media.getAssets().find((a) => a.id === element.mediaId);
	return asset?.file ? applyVideoEffect(editor, { trackId, element, asset }, effectFor(family, values), values, onJob) : null;
}

/**
 * Cutout → Remove background on a photo: one PNG with alpha made on this Mac (studio/server/photo-matte.ts — Apple
 * Vision's subject lift, free, about a second), added to Media (Results) and shown by the photo clip in one undo step.
 * Its switch in the section (or ⌘Z) brings the original back.
 */
export function applyToPhoto(trackId: string, elementId: string, values: ParamValues): boolean {
	const editor = EditorCore.getInstance();
	const element = findElement(editor, trackId, elementId);
	if (element?.type !== "image") return false;
	const asset = editor.media.getAssets().find((a) => a.id === element.mediaId);
	if (!asset?.file) return false;
	void applyPhotoEffect(editor, trackId, element, asset, "background", values);
	return true;
}

async function runOnPhoto(editor: EditorCore, trackId: string, element: ImageElement, asset: MediaAsset, values: ParamValues, options: AiRunOptions = {}): Promise<AiRunOutcome | null> {
	const context = clipContext(editor, trackId, element);
	if (!context) return null;
	const { projectId } = context;
	const assets = editor.media.getAssets();
	const family = FAMILIES.background;
	// Again on a photo that shows a cut-out: from the photo it was made from (the new settings replace the old).
	let source = asset;
	if (!options.detached && asset.neural && neuralEffect(asset.neural.effect)?.family === "background") {
		const from = assets.find((a) => a.id === asset.neural?.sourceId);
		if (from?.file) source = from;
	}
	const params = helperOptions(family, values);
	const label = describe(family, values);
	const effect = effectFor("background", values);
	const key = await sha([VERSION, "photo", source.id, source.file.size, JSON.stringify(Object.entries(params).sort())].join("|"));
	if (asset.neural?.key === key) {
		toast(`${label} is already on this photo`);
		return null;
	}
	const runKey = JSON.stringify([projectId, context.sceneId, element.id, key]);
	if (runningOnClip.has(runKey)) return null;
	runningOnClip.add(runKey);
	const controller = new AbortController();
	const { signal } = controller;
	const jobId = jobCenter.start({ cancel: () => controller.abort(), kind: "other", title: label, stage: "Finding what to keep", progress: 0.15, tab: "effects", place: { elements: [element.id] } });
	noteJob(projectId, context.sceneId, element.id, jobId);
	options.onJob?.(jobId);
	let outcome: MediaAsset | null = null;
	let patch: AiClipPatch = {};
	try {
		let result = await cachedResult(editor, projectId, key);
		signal.throwIfAborted();
		if (!result) {
			let outBlob: Blob;
			if (DEMO) {
				const { runBrowserWaveSpeedNeural } = await import("@/web/neural/wavespeed-neural");
				const ws = await runBrowserWaveSpeedNeural({
					file: source.file,
					family: "background",
					values,
					isVideo: false,
					signal,
					onProgress: (stage, progress) => jobCenter.update(jobId, { stage, progress }),
				});
				outBlob = ws.blob;
			} else {
				const query = new URLSearchParams({ key, params: JSON.stringify(params) });
				const res = await fetch(`${BASE}/neural/photo?${query}`, { method: "POST", signal, headers: { "X-Studio": "1", "Content-Type": "application/octet-stream" }, body: source.file });
				if (!res.ok) {
					const data = await res.json().catch(() => null);
					throw new Error(data?.error || "Remove background failed");
				}
				outBlob = await res.blob();
			}
			signal.throwIfAborted();
			jobCenter.update(jobId, { stage: "Applying to the clip", progress: 0.9 });
			const file = new File([outBlob], `${baseName(source.name)} · ${effect.done}.png`, { type: "image/png" });
			result = await addResult(editor, projectId, file, {
				effect: effect.id,
				key,
				label,
				params: values as NeuralAssetInfo["params"],
				sourceId: source.id,
				originalId: source.neural?.originalId ?? source.id,
				offset: 0,
			});
		}
		signal.throwIfAborted();
		outcome = result;
		patch = { mediaId: result.id, aiOff: undefined };
		const same = context.current() != null;
		if (same && !options.detached) updateAiClip(editor, trackId, element.id, patch);
		jobCenter.finish(jobId, same || options.detached ? effect.done : `${effect.done} — the photo changed meanwhile`);
	} catch (error) {
		outcome = null;
		if (signal.aborted || (error as Error)?.name === "AbortError") {
			jobCenter.cancelled(jobId);
			return null;
		}
		jobCenter.fail(jobId, error instanceof Error ? error.message : `${label} failed`);
		if (!options.detached) jobCenter.update(jobId, { retry: () => { if (context.current()) void runOnPhoto(editor, trackId, element, asset, values); } });
	} finally {
		runningOnClip.delete(runKey);
	}
	return outcome ? { result: outcome, patch } : null;
}

const runningOnClip = new Set<string>();

/** The first media before a run of Picture quality steps (new or old Enhance / Denoise / Upscale) and the seconds
 *  their pieces start into it: the tool always works from the user's picture, never from its own earlier result. */
function beforeQuality(assets: MediaAsset[], asset: MediaAsset): { source: MediaAsset; shift: number } {
	let current = asset;
	let shift = 0;
	for (let hops = 0; current.neural && current.neural.scope !== "media" && hops < 32; hops++) {
		const family = neuralEffect(current.neural.effect)?.family;
		if (!family || !QUALITY_GROUP.has(family)) break;
		const from = assets.find((a) => a.id === current.neural?.sourceId);
		if (!from?.file) break;
		shift += current.neural.offset ?? 0;
		current = from;
	}
	return { source: current, shift };
}

/**
 * Picture quality on a photo (WISHES 98): clean-up, detail and size in one PNG made on this Mac by the same helper
 * (`neuralfx photo --mode quality`, through the photo route the server already has: factor, clean-up and detail ride
 * on its blur / feather / edge keys), added to Media and shown by the photo clip in one undo step.
 */
async function runQualityOnPhoto(editor: EditorCore, trackId: string, element: ImageElement, asset: MediaAsset, values: ParamValues, options: AiRunOptions = {}): Promise<AiRunOutcome | null> {
	const context = clipContext(editor, trackId, element);
	if (!context) return null;
	const { projectId } = context;
	const assets = editor.media.getAssets();
	const family = FAMILIES.quality;
	const source = options.detached ? asset : beforeQuality(assets, asset).source;
	const clean = String(values.clean ?? "light");
	const params = {
		mode: "quality",
		blur: qualityFactor(values),
		feather: clean === "strong" ? 2 : clean === "off" ? 0 : 1,
		edge: String(values.detail ?? "on") === "on" ? 1 : 0,
	};
	const label = describe(family, values);
	const effect = effectFor("quality", values);
	const key = await sha([VERSION, "photo-quality", source.id, source.file.size, JSON.stringify(Object.entries(params).sort())].join("|"));
	if (asset.neural?.key === key) {
		toast(`${label} is already on this photo`);
		return null;
	}
	const runKey = JSON.stringify([projectId, context.sceneId, element.id, key]);
	if (runningOnClip.has(runKey)) return null;
	runningOnClip.add(runKey);
	const controller = new AbortController();
	const { signal } = controller;
	const jobId = jobCenter.start({ cancel: () => controller.abort(), kind: "other", title: label, stage: "Improving the picture", progress: 0.15, tab: "effects", place: { elements: [element.id] } });
	noteJob(projectId, context.sceneId, element.id, jobId);
	options.onJob?.(jobId);
	let outcome: MediaAsset | null = null;
	let patch: AiClipPatch = {};
	try {
		let result = await cachedResult(editor, projectId, key);
		signal.throwIfAborted();
		if (!result) {
			let outBlob: Blob;
			if (DEMO) {
				const { runBrowserWaveSpeedNeural } = await import("@/web/neural/wavespeed-neural");
				const ws = await runBrowserWaveSpeedNeural({
					file: source.file,
					family: "quality",
					values,
					isVideo: false,
					signal,
					onProgress: (stage, progress) => jobCenter.update(jobId, { stage, progress }),
				});
				outBlob = ws.blob;
			} else {
				const query = new URLSearchParams({ key, params: JSON.stringify(params) });
				const res = await fetch(`${BASE}/neural/photo?${query}`, { method: "POST", signal, headers: { "X-Studio": "1", "Content-Type": "application/octet-stream" }, body: source.file });
				if (!res.ok) throw new Error("This photo couldn't be improved.");
				outBlob = await res.blob();
			}
			signal.throwIfAborted();
			jobCenter.update(jobId, { stage: "Applying to the clip", progress: 0.9 });
			const file = new File([outBlob], `${baseName(source.name)} · ${effect.done}.png`, { type: "image/png" });
			result = await addResult(editor, projectId, file, {
				effect: effect.id,
				key,
				label,
				params: values as NeuralAssetInfo["params"],
				sourceId: source.id,
				originalId: source.neural?.originalId ?? source.id,
				offset: 0,
			});
		}
		signal.throwIfAborted();
		outcome = result;
		patch = { mediaId: result.id, aiOff: undefined };
		const same = context.current() != null;
		if (same && !options.detached) updateAiClip(editor, trackId, element.id, patch);
		jobCenter.finish(jobId, same || options.detached ? effect.done : `${effect.done} — the photo changed meanwhile`);
	} catch (error) {
		outcome = null;
		if (signal.aborted || (error as Error)?.name === "AbortError") {
			jobCenter.cancelled(jobId);
			return null;
		}
		jobCenter.fail(jobId, error instanceof Error ? error.message : `${label} failed`);
		if (!options.detached) jobCenter.update(jobId, { retry: () => { if (context.current()) void runQualityOnPhoto(editor, trackId, element, asset, values); } });
	} finally {
		runningOnClip.delete(runKey);
	}
	return outcome ? { result: outcome, patch } : null;
}

/** Separations (separate_voice) running, by clip id: the hearing waits for them (the clip's sound is about to change). */
const separating = new Map<string, Promise<void>>();

/** The separations running on the clip whose id starts with `id` (every running one without it). */
export function separationsRunning(id?: string): Array<Promise<void>> {
	return [...separating.entries()].filter(([k]) => !id || k === id || k.startsWith(id)).map(([, p]) => p);
}

/** What Separate calls its results: «<song> · voice» (the clip) and «<song> · music» (under it), files to match. */
export function separationNames(sourceName: string): { voice: string; music: string; voiceFile: string; musicFile: string } {
	const base = baseName(sourceName).replace(/ · (voice|music)$/i, "");
	return { voice: `${base} · voice`, music: `${base} · music`, voiceFile: `${base} · voice.mov`, musicFile: `${base} · music.m4a` };
}

// The jobs of each clip (its preview pass and export-quality pass), for the inspector's status rows.
// Duplicated projects/scenes can preserve element IDs: only the original clip owns its Stop and Retry.
const clipJobKey = (projectId: string, sceneId: string, elementId: string) => JSON.stringify([projectId, sceneId, elementId]);
const clipJobs = new Map<string, string[]>();
function noteJob(projectId: string, sceneId: string, elementId: string, jobId: string) {
	const key = clipJobKey(projectId, sceneId, elementId);
	clipJobs.set(key, [jobId, ...(clipJobs.get(key) ?? [])].slice(0, 4));
}
export function jobIdsOfClip(elementId: string): string[] {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	return projectId && sceneId ? clipJobs.get(clipJobKey(projectId, sceneId, elementId)) ?? [] : [];
}

async function sha(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

const VIDEO_EXT = /\.(mp4|mov|m4v|qt|webm|mkv)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|aif|aiff|flac|ogg|opus|caf)$/i;
/** The name the clip's file is sent under: with a real extension (stored files may have none). */
function uploadName(asset: MediaAsset): string {
	for (const name of [asset.name, asset.file.name]) if (name && (VIDEO_EXT.test(name) || (asset.type === "audio" && AUDIO_EXT.test(name)))) return name;
	const ext = ({ "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" } as Record<string, string>)[asset.file.type] ?? "mov";
	return `${baseName(asset.name || "clip")}.${ext}`;
}

function baseName(name: string): string {
	const dot = name.lastIndexOf(".");
	return (dot > 0 ? name.slice(0, dot) : name) || "Clip";
}

function formatSeconds(s: number): string {
	return s < 60 ? `${s < 10 ? s.toFixed(1) : Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/** The first media of an AI chain and the offset (s) of `asset` inside it. */
export function originalOf(assets: MediaAsset[], asset: MediaAsset): { original: MediaAsset; offset: number } | null {
	let current = asset;
	let offset = 0;
	for (let hops = 0; current.neural && current.neural.scope !== "media" && !isMusicStem(current) && hops < 32; hops++) {
		offset += current.neural.offset ?? 0;
		const next = assets.find((a) => a.id === current.neural?.sourceId);
		if (!next) {
			const root = assets.find((a) => a.id === current.neural?.originalId);
			return root ? { original: root, offset } : null;
		}
		current = next;
	}
	return current === asset ? null : { original: current, offset };
}

// The clip's file is sent to the server once per media; the export-quality pass reuses it.
const sentSources = new Map<string, string>();

function send(
	file: File,
	query: URLSearchParams,
	onProgress: (v: number) => void,
	signal: AbortSignal,
	withBody: boolean,
): Promise<{ job: ServerJob; source: string | null }> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(new Cancelled());
			return;
		}
		const xhr = new XMLHttpRequest();
		xhr.open("POST", `${BASE}/neural?${query}`);
		xhr.setRequestHeader("X-Studio", "1");
		xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
		xhr.onload = () => {
			let data: any = null;
			try {
				data = JSON.parse(xhr.responseText);
			} catch {}
			if (xhr.status >= 200 && xhr.status < 300 && data?.job?.id) resolve(data);
			else reject(new Error(data?.error || "Couldn't send the clip to the AI effect"));
		};
		xhr.onerror = () => reject(new Error("Gaziyav's local server is not responding. Restart Gaziyav."));
		xhr.onabort = () => reject(new Cancelled());
		const abort = () => xhr.abort();
		signal.addEventListener("abort", abort, { once: true });
		xhr.onloadend = () => signal.removeEventListener("abort", abort);
		xhr.send(withBody ? file : null);
	});
}

async function getJson<T>(path: string): Promise<T> {
	const res = await fetch(`${BASE}/${path}`, { headers: { "X-Studio": "1" } });
	const data = await res.json().catch(() => null);
	if (!res.ok) throw new Error(data?.error || `Request failed (HTTP ${res.status})`);
	return data as T;
}

/** Runs the helper on the server (or takes the cached result). Progress 0–0.95 through `report`. */
async function processOnServer({
	source,
	effect,
	params,
	key,
	start,
	length,
	signal,
	report,
	onServerJob,
}: {
	source: MediaAsset;
	effect: { op: string; name: string };
	params: Record<string, string | number>;
	key: string;
	start: number;
	length: number;
	signal: AbortSignal;
	report: (progress: number, stage: string) => void;
	onServerJob: (id: string) => void;
}): Promise<ServerResult> {
	if (signal.aborted) throw new Cancelled();
	const { hit } = await getJson<{ hit: ServerResult | null }>(`neural/cache/${key}`);
	if (signal.aborted) throw new Cancelled();
	if (hit) return hit;
	const query = new URLSearchParams({
		op: effect.op,
		key,
		name: uploadName(source),
		params: JSON.stringify(params),
		length: String(length),
		title: effect.name,
	});
	if (start > 0) query.set("start", start.toFixed(4));
	if (Math.abs(length - (source.duration ?? length)) > 0.01 || start > 0) query.set("duration", length.toFixed(4));
	const known = sentSources.get(source.id);
	let started: { job: ServerJob; source: string | null };
	try {
		if (known) query.set("source", known);
		started = await send(source.file, query, (v) => report(v * 0.05, "Sending the clip"), signal, !known);
	} catch (error) {
		if (!known || error instanceof Cancelled) throw error;
		// The server forgot the earlier copy (restart, cleanup): send the file again.
		sentSources.delete(source.id);
		query.delete("source");
		started = await send(source.file, query, (v) => report(v * 0.05, "Sending the clip"), signal, true);
	}
	if (started.source) sentSources.set(source.id, started.source);
	onServerJob(started.job.id);
	if (signal.aborted) throw new Cancelled();
	let job = started.job;
	let misses = 0;
	while (job.status === "running") {
		await new Promise((r) => setTimeout(r, 300));
		if (signal.aborted) throw new Cancelled();
		try {
			job = await getJson<ServerJob>(`jobs/${job.id}`);
			misses = 0;
		} catch (error) {
			if (++misses >= 8) throw error;
			continue;
		}
		const stage = job.stages[0];
		report(0.05 + (stage?.progress ?? 0) * 0.9, stage?.detail || stage?.title || effect.name);
	}
	if (job.status === "cancelled") throw new Cancelled();
	if (job.status !== "done" || !job.result) throw new Error(job.error || `${effect.name} failed`);
	return job.result;
}

/** A result from the server's cache: a movie, or (`sound`) an AAC sound file. */
async function download(key: string, name: string, sound = false, signal?: AbortSignal): Promise<File> {
	const res = await fetch(`${BASE}/neural/file/${key}`, { headers: { "X-Studio": "1" }, signal });
	if (!res.ok) {
		const data = await res.json().catch(() => null);
		throw new Error(data?.error || "Couldn't get the AI effect's result");
	}
	return new File([await res.blob()], sound ? name.replace(/\.mov$/, ".m4a") : name, { type: sound ? "audio/mp4" : "video/quicktime" });
}

const importingResults = new Map<string, Promise<MediaAsset>>();
const resultKey = (projectId: string, key: string, scope: NonNullable<NeuralAssetInfo["scope"]>) => JSON.stringify([projectId, key, scope]);

async function cachedResult(editor: EditorCore, projectId: string, key: string, scope: NonNullable<NeuralAssetInfo["scope"]> = "clip"): Promise<MediaAsset | undefined> {
	const pending = importingResults.get(resultKey(projectId, key, scope));
	if (pending) return pending;
	if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return undefined;
	return editor.media.getAssets().find((asset) => asset.neural?.key === key && (asset.neural.scope ?? "clip") === scope && asset.file.size > 0);
}

/** Reuse the project's stored render, including when another clip is still importing it. */
export async function addResult(
	editor: EditorCore,
	projectId: string,
	file: File,
	neural: NeuralAssetInfo,
	ephemeral = false,
): Promise<MediaAsset> {
	const scope = neural.scope ?? "clip";
	const key = resultKey(projectId, neural.key, scope);
	const pending = importingResults.get(key);
	if (pending) return pending;
	if (editor.project.getActiveOrNull()?.metadata.id === projectId) {
		const current = editor.media.getAssets().find((asset) => asset.neural?.key === neural.key && (asset.neural.scope ?? "clip") === scope);
		if (current) return current;
	}
	const importing = (async () => {
		const [processed] = await processMediaAssets({ files: [file] });
		if (!processed) throw new Error("The editor couldn't read the AI effect's result");
		const asset = { ...processed, origin: "result" as const, neural: { ...neural, scope }, ephemeral };
		const added = await editor.media.addMediaAsset({ projectId, asset });
		if (!added) throw new Error("Not enough storage space for the result — free some disk space and retry");
		return added;
	})();
	importingResults.set(key, importing);
	try {
		return await importing;
	} finally {
		importingResults.delete(key);
	}
}

function findElement(editor: EditorCore, trackId: string, elementId: string): TimelineElement | undefined {
	return editor.timeline
		.getElementsWithTracks({ elements: [{ trackId, elementId }] })
		.find((x) => x.element.id === elementId)?.element;
}

export function clipContext<T extends AiInput>(editor: EditorCore, trackId: string, element: T) {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	if (!projectId || !sceneId) return null;
	const file = editor.media.getAssets().find((asset) => asset.id === element.mediaId)?.file;

	const current = (): T | null => {
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return null;
		const live = findElement(editor, trackId, element.id);
		if (!live || live.type !== element.type || !("mediaId" in live) || live.mediaId !== element.mediaId) return null;
		if (!file || !editor.media.getAssets().some((asset) => asset.id === live.mediaId && asset.file === file)) return null;
		if (live.trimStart !== element.trimStart || live.trimEnd !== element.trimEnd || live.duration !== element.duration || live.sourceDuration !== element.sourceDuration) return null;
		if (("aiOff" in live ? live.aiOff : undefined) !== ("aiOff" in element ? element.aiOff : undefined)) return null;
		if (("retime" in live ? live.retime : undefined) !== ("retime" in element ? element.retime : undefined)) return null;
		return live as T;
	};
	return { projectId, sceneId, current };
}

function updateAiClip(editor: EditorCore, trackId: string, elementId: string, patch: Partial<TimelineElement>) {
	editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ trackId, elementId, patch }] }) });
}

async function runOnClip(editor: EditorCore, target: Target, effect: NeuralEffect, values: ParamValues, options: AiRunOptions = {}): Promise<AiRunOutcome | null> {
	const { element } = target;
	const context = clipContext(editor, target.trackId, element);
	if (!context) return null;
	const { projectId } = context;
	const assets = editor.media.getAssets();

	const family: NeuralFamily = FAMILIES[effect.family];
	// Picture quality picks its helper call from the settings (same size: enhance; bigger: upscale with the clean-up in
	// the same pass); every other tool has one.
	const request = family.id === "quality" ? qualityRequest(values) : { op: family.op, params: helperOptions(family, values) };
	if (!request) return null;
	// Applying the same kind of AI effect again replaces the earlier one: work from the media it was made from.
	let source = target.asset;
	let shift = 0;
	if (!options.detached && family.id === "quality") {
		// Picture quality replaces every quality step the clip shows (its own, or the old Enhance / Denoise / Upscale):
		// one new step from the picture before them; one ⌘Z gives the old steps back.
		({ source, shift } = beforeQuality(assets, target.asset));
	} else if (!options.detached && target.asset.neural && target.asset.neural.scope !== "media" && !isMusicStem(target.asset) && neuralEffect(target.asset.neural.effect)?.family === effect.family) {
		const from = assets.find((a) => a.id === target.asset.neural?.sourceId);
		if (from?.file) {
			source = from;
			shift = target.asset.neural.offset ?? 0;
		}
	}
	const trimStart = sec(element.trimStart) + shift;
	const visible = sourceSpan(element);
	const sourceLength = source.duration ?? trimStart + visible + sec(element.trimEnd);
	const onSound = family.tool === "audio";
	// The whole file, unless the clip uses a short piece of a long one (then the piece plus 1 s handles). Sound is
	// always the whole file: it is fast, and a copied picture can only start at a key frame.
	let start = 0;
	let length = sourceLength;
	if (!onSound && sourceLength > Math.max(60, visible + 20)) {
		start = Math.max(0, trimStart - 1);
		length = Math.min(sourceLength - start, trimStart - start + visible + 1);
	}
	const params = request.params;
	// An audio clip gets sound back (a video's picture isn't needed). Separate: the engine the user has, and the music's key.
	const soundOnly = onSound && element.type === "audio";
	if (soundOnly) params.kind = "audio";
	if (family.id === "separate") params.engine = values.engine === "quick" ? "apple" : await separationEngine();
	// Color match: the reference's colours (its histogram, measured by the panel) are part of the request and of the key.
	if (family.id === "colorMatch") params.ref = String(values.ref ?? "");
	const twoPass = family.op === "matte";
	const label = describe(family, values);
	// Older Retouch files can have invalid scanlines when the source has non-square pixels.
	const version = request.op === "retouch" ? "retouch-2" : VERSION;
	const keyFor = (quality: string) =>
		sha(
			[version, source.id, source.file.size, request.op, JSON.stringify(Object.entries(params).sort()), start.toFixed(3), length.toFixed(3), quality].join("|"),
		);
	const key = await keyFor(twoPass ? "balanced" : "");
	const musicKey = family.id === "separate" ? await keyFor("music") : null;
	if (musicKey) params.musicKey = musicKey;
	// The clip already shows this very result (the same tool, the same settings): nothing to redo (Separate would lay a
	// second music clip).
	if (target.asset.neural?.key === key) {
		toast(`${label} is already on this clip`);
		return null;
	}
	// The same effect with the same settings already running on this clip: nothing to start.
	const runKey = JSON.stringify([projectId, context.sceneId, element.id, key]);
	if (runningOnClip.has(runKey)) {
		toast(`${label} is already running on this clip`);
		return null;
	}
	runningOnClip.add(runKey);
	const separation = family.id === "separate" ? Promise.withResolvers<void>() : undefined;
	if (separation) separating.set(element.id, separation.promise);
	const names = family.id === "separate" ? separationNames(source.name) : null;

	const controller = new AbortController();
	let serverJob: string | null = null;
	const began = Date.now();
	const jobId = jobCenter.start({
		kind: "other",
		title: label,
		stage: "Preparing the clip",
		progress: 0,
		tab: "effects",
		place: { elements: [element.id] },
		cancel: () => {
			controller.abort();
			if (serverJob) void fetch(`${BASE}/jobs/${serverJob}`, { method: "DELETE", headers: { "X-Studio": "1" } }).catch(() => {});
		},
	});
	noteJob(projectId, context.sceneId, element.id, jobId);
	options.onJob?.(jobId);
	let outcome: MediaAsset | null = null;
	let patch: AiClipPatch = {};
	let qualityWork: Promise<void> | undefined;
	let music: MediaAsset | null = null;
	try {
		// The tool's model, when it isn't on this Mac yet: downloaded now, inside this very progress («Downloading the
		// model · 504 MB · 3 %»), Cancel stops it — no question first. Started in Settings → Services, it is the same download.
		// The bar never goes back: the work after a download fills what the download left.
		let floor = 0;
		const browserWaveSpeed = DEMO && (family.id === "quality" || family.id === "background");
		const model = browserWaveSpeed ? null : modelFor(family, values);
		if (model && params.engine !== "apple") {
			await requireModel(model, {
				signal: controller.signal,
				onProgress: (f, label) => {
					floor = 0.2 * f;
					jobCenter.update(jobId, { stage: label, progress: floor });
				},
			});
		}
		if (controller.signal.aborted) throw new Cancelled();
		const info: NeuralAssetInfo = {
			effect: effect.id,
			key,
			label,
			scope: "clip",
			params: values as NeuralAssetInfo["params"],
			sourceId: source.id,
			originalId: source.neural?.originalId ?? source.id,
			offset: browserWaveSpeed ? 0 : start,
			...(!browserWaveSpeed && twoPass ? { quality: "balanced" as const } : {}),
		};
		// The same clip and settings were processed before in this project: reuse that media.
		let result = await cachedResult(editor, projectId, key);
		let stats: ServerResult | null = null;
		if (!result) {
			if (browserWaveSpeed) {
				const { runBrowserWaveSpeedNeural } = await import("@/web/neural/wavespeed-neural");
				const ws = await runBrowserWaveSpeedNeural({
					file: source.file,
					family: family.id === "quality" ? "quality" : "background",
					values,
					isVideo: true,
					signal: controller.signal,
					onProgress: (stage, progress) => jobCenter.update(jobId, { stage, progress }),
				});
				jobCenter.update(jobId, { stage: "Applying to the clip", progress: 0.96 });
				const file = new File([ws.blob], `${baseName(source.name)} · ${effect.done}.${ws.ext}`, { type: ws.mime });
				if (controller.signal.aborted) throw new Cancelled();
				result = await addResult(editor, projectId, file, info);
			} else {
				stats = await processOnServer({
					source,
					effect: { op: request.op, name: label },
					params: twoPass ? { ...params, quality: "balanced" } : params,
					key,
					start,
					length,
					signal: controller.signal,
					report: (progress, stage) => jobCenter.update(jobId, { progress: floor + (1 - floor) * progress, stage }),
					onServerJob: (id) => {
						serverJob = id;
					},
				});
				jobCenter.update(jobId, { stage: "Applying to the clip", progress: floor + (1 - floor) * 0.96 });
				const file = await download(key, names ? names.voiceFile : `${baseName(source.name)} · ${effect.done}.mov`, soundOnly);
				if (controller.signal.aborted) throw new Cancelled();
				result = await addResult(editor, projectId, file, info);
			}
		}
		// Separate: the music as media of its own (made in the same run, under its own key).
		if (musicKey) {
			music = (await cachedResult(editor, projectId, musicKey)) ?? null;
			if (!music) {
				const file = await download(musicKey, names ? names.musicFile : `${baseName(source.name)} · Music.m4a`, true);
				if (controller.signal.aborted) throw new Cancelled();
				music = await addResult(editor, projectId, file, { ...info, key: musicKey, label: "Music" });
			}
		}

		if (controller.signal.aborted) throw new Cancelled();
		outcome = result;
		// One undo step: the clip now shows the result (and Separate's music lies under it); trims shift when only a
		// piece was processed.
		const now = context.current();
		const sameClip = now != null;
		const clipPatch: AiClipPatch = {
			...mediaPatch(element, result, browserWaveSpeed ? shift : shift - start, undefined),
			...(names && !options.detached && now?.name === element.name ? { name: names.voice } : {}),
		};
		patch = clipPatch;
		if (now && !options.detached) {
			commitBakedClip(editor, target.trackId, now, patch, false, music ?? undefined, Boolean(music));
		}
		const took = (Date.now() - began) / 1000;
		const speed = stats && !stats.cached ? ` · ${formatSeconds(took)}${stats.fps > 0 ? `, ${Math.round(stats.fps)} fps` : ""}` : " · from cache";
		// Separate says where each part went (Claude reads the job's line): the voice is the clip, the music lies under it.
		const placedMusic = music && sameClip ? editor.scenes.getActiveScene().tracks.audio.flatMap((t) => t.elements as TimelineElement[]).find((e) => "mediaId" in e && (e as { mediaId?: string }).mediaId === music?.id && e.startTime === now?.startTime) : undefined;
		const parts = names && sameClip ? `: voice → clip ${element.id.slice(0, 8)} «${names.voice}» (media ${result.id.slice(0, 8)})${music ? ` · music → ${placedMusic ? `clip ${placedMusic.id.slice(0, 8)}` : "Media"} «${names.music}» (media ${music.id.slice(0, 8)})` : ""}; both together are the song` : "";
		jobCenter.finish(jobId, sameClip || options.detached ? `${effect.done}${parts}${speed}` : `${effect.done} — the clip changed meanwhile`);
		jobCenter.update(jobId, { messageDetail: "An effect on the clip: its eye or 🗑 in the clip's Effects tab (or ⌘Z) brings the original back" });

		if (!browserWaveSpeed && twoPass && (sameClip || options.detached) && result.neural && !result.neural.exportId) {
			qualityWork = refineForExport({ onJob: options.onJob, editor, projectId, sceneId: context.sceneId, elementId: element.id, preview: result, source, effect, family, params, label, start, length, keyFor, values });
		}
	} catch (error) {
		outcome = null;
		qualityWork = undefined;
		// Cancelled here, or its model's download cancelled in Settings → Services (an AbortError): no error, nothing red.
		if (error instanceof Cancelled || controller.signal.aborted || (error as Error)?.name === "AbortError") {
			jobCenter.cancelled(jobId);
			return null;
		}
		jobCenter.fail(jobId, error instanceof Error ? error.message : `${label} failed`);
		if (!options.detached) jobCenter.update(jobId, { retry: () => { if (context.current()) void runOnClip(editor, target, effect, values); } });
	} finally {
		runningOnClip.delete(runKey);
		if (separation) {
			if (separating.get(element.id) === separation.promise) separating.delete(element.id);
			separation.resolve();
		}
	}
	return outcome ? { result: outcome, patch, qualityWork, ...(music ? { music } : {}) } : null;
}

/** Selects a clip as the last step of a batch (and again on redo); nothing to undo. */
class SelectClip extends Command {
	constructor(private readonly ref: { trackId: string; elementId: string }) {
		super();
	}
	execute() {
		return createElementSelectionResult([this.ref]);
	}
	undo() {}
}

/** The model a tool runs on, for these settings (none: it runs without one). */
function modelFor(family: NeuralFamily, values: ParamValues): ModelId | null {
	return typeof family.model === "function" ? family.model(values) : (family.model ?? null);
}

/**
 * Separate's engine: the downloaded one (Demucs; the run gets it first when it isn't here yet), or the one built into
 * macOS on a Mac that can't run it.
 */
async function separationEngine(): Promise<"demucs" | "apple"> {
	const state = useOndeviceStore.getState().state ?? (await useOndeviceStore.getState().refresh());
	const model = state?.models.find((m) => m.id === "separate");
	return model?.unsupported ? "apple" : "demucs";
}

/** Separate's music clip: the same piece of the same moment as the clip it came from, on an audio track. */
function musicElement(clip: VideoElement | UploadAudioElement, music: MediaAsset, separatedMusic: NonNullable<UploadAudioElement["separatedMusic"]>): UploadAudioElement {
	const element = buildElementFromMedia({ mediaId: music.id, mediaType: "audio", name: music.name, duration: clip.duration, startTime: clip.startTime }) as UploadAudioElement;
	return { ...element, trimStart: clip.trimStart, trimEnd: clip.trimEnd, sourceDuration: clip.sourceDuration, retime: clip.retime, separatedMusic };
}

/** Remove Background's accurate pass, in the background; export uses it (and waits for it if needed). */
function refineForExport({
	onJob,
	editor,
	projectId,
	sceneId,
	elementId,
	preview,
	source,
	effect,
	family,
	params,
	label,
	start,
	length,
	keyFor,
	values,
}: {
	onJob?: (id: string) => void;
	editor: EditorCore;
	projectId: string;
	sceneId: string;
	elementId: string;
	preview: MediaAsset;
	source: MediaAsset;
	effect: NeuralEffect;
	family: NeuralFamily;
	params: Record<string, string | number>;
	label: string;
	start: number;
	length: number;
	keyFor: (quality: string) => Promise<string>;
	values: ParamValues;
}): Promise<void> {
	const controller = new AbortController();
	let serverJob: string | null = null;
	const work = (async () => {
		const key = await keyFor("accurate");
		const jobId = jobCenter.start({
			kind: "other",
			title: `${family.name} · export quality`,
			stage: "Accurate edges for export",
			progress: 0,
			tab: "effects",
			cancel: () => {
				controller.abort();
				if (serverJob) void fetch(`${BASE}/jobs/${serverJob}`, { method: "DELETE", headers: { "X-Studio": "1" } }).catch(() => {});
			},
		});
		noteJob(projectId, sceneId, elementId, jobId);
		onJob?.(jobId);
		try {
			let twin = await cachedResult(editor, projectId, key);
			if (!twin) {
				await processOnServer({
					source,
					effect: { op: family.op, name: family.name },
					params: { ...params, quality: "accurate" },
					key,
					start,
					length,
					signal: controller.signal,
					report: (progress, stage) => jobCenter.update(jobId, { progress, stage: `Accurate edges for export · ${stage}` }),
					onServerJob: (id) => {
						serverJob = id;
					},
				});
				const file = await download(key, `${baseName(source.name)} · ${effect.done} (export).mov`);
				twin = await addResult(
					editor,
					projectId,
					file,
					{
						effect: effect.id,
						key,
						label: `${label} · export quality`,
						params: values as NeuralAssetInfo["params"],
						sourceId: source.id,
						originalId: source.neural?.originalId ?? source.id,
						offset: start,
						quality: "accurate",
					},
					true,
				);
			}
			// Link the preview copy to its export copy (media info, not an edit: nothing to undo).
			const neural = { ...(preview.neural as NeuralAssetInfo), exportId: twin.id };
			if (editor.project.getActiveOrNull()?.metadata.id === projectId) {
				editor.media.setAssets({
					assets: editor.media.getAssets().map((a) => (a.id === preview.id ? { ...a, neural } : a)),
				});
			}
			await storageService.updateMediaNeuralInfo({ projectId, id: preview.id, neural });
			jobCenter.finish(jobId, "Export will use the accurate cut-out");
			const sent = sentSources.get(source.id);
			if (sent) {
				sentSources.delete(source.id);
				void fetch(`${BASE}/file/${sent}`, { method: "DELETE", headers: { "X-Studio": "1" } }).catch(() => {});
			}
		} catch (error) {
			if (error instanceof Cancelled || controller.signal.aborted) {
				jobCenter.cancelled(jobId);
				return;
			}
			jobCenter.fail(jobId, `${error instanceof Error ? error.message : "Failed"} — export uses the preview cut-out`);
		}
	})();
	trackExportQuality(work);
	return work;
}

/**
 * The AI effects on a clip as the inspector lists them, first to last: each result was made from the one before (the
 * clip shows the last; while its eye is off, the media before it — `element.aiOff` keeps the result).
 */
function assetsForClip(assets: MediaAsset[], element: AiInput): MediaAsset[] {
	return element.type === "video" ? withBakedMotion(assets, element) : assets;
}

export function aiStepsOf(assets: MediaAsset[], element: AiInput): MediaAsset[] {
	const byId = new Map(assetsForClip(assets, element).map((asset) => [asset.id, asset]));
	const steps: MediaAsset[] = [];
	const seen = new Set<string>();
	let current = byId.get(element.aiOff ?? element.mediaId);
	while (current?.neural && current.neural.scope !== "media" && !isMusicStem(current) && !seen.has(current.id)) {
		seen.add(current.id);
		steps.push(current);
		current = byId.get(current.neural.sourceId);
	}
	return steps.reverse();
}

interface SourceTimeMap {
	offset: number;
	reversed: boolean;
}

/** Map time in a processed file back into one of its input files. */
function timeInto(assets: MediaAsset[], from: MediaAsset, to: MediaAsset): SourceTimeMap | null {
	const byId = new Map(assets.map((asset) => [asset.id, asset]));
	const seen = new Set<string>();
	let current: MediaAsset | undefined = from;
	let offset = 0;
	let reversed = false;
	while (current && current.id !== to.id) {
		if (!current.neural || seen.has(current.id)) return null;
		seen.add(current.id);
		if (current.motionProxy?.reverse) {
			offset = current.motionProxy.b - offset;
			reversed = !reversed;
		} else {
			offset += current.neural.offset ?? 0;
		}
		current = byId.get(current.neural.sourceId);
	}
	return current?.id === to.id ? { offset, reversed } : null;
}

export function mediaPatch(element: AiInput, to: MediaAsset, offset: number, aiOff: string | undefined, reversed = false): AiClipPatch {
	const patch: AiClipPatch = { mediaId: to.id, aiOff };
	if (element.type !== "image" && (offset !== 0 || reversed || to.duration != null)) {
		const visible = sourceSpan(element);
		const start = sec(element.trimStart);
		const trimStart = reversed ? offset - start - visible : start + offset;
		patch.trimStart = mt(trimStart);
		const total = to.duration ?? trimStart + visible;
		patch.trimEnd = mt(total - trimStart - visible);
		patch.sourceDuration = mt(total);
	}
	return patch;
}

export function withTrackerTiming(element: AiInput, patch: AiClipPatch, reversed = false): Partial<TimelineElement> {
	if (element.type !== "video" || patch.trimStart == null || !element.trackers?.length) return patch;
	const old = sec(element.trimStart);
	const next = sec(patch.trimStart);
	if (!reversed && old === next) return patch;
	return { ...patch, trackers: sourceShiftedTrackers(element.trackers, reversed ? next + old + sourceSpan(element) : next - old, reversed) };
}

function reversedLinkFor(assets: MediaAsset[], element: VideoElement, mediaId: string): VideoElement["reversed"] {
	const steps = aiStepsOf(assets, { ...element, mediaId, aiOff: undefined }).filter((asset) => asset.motionProxy?.reverse);
	const proxy = steps.at(-1)?.motionProxy;
	if (steps.length % 2 === 0 || !proxy) return undefined;
	const parent = assets.find((asset) => asset.id === proxy.of);
	return { mediaId: proxy.of, a: proxy.a, b: proxy.b, sourceDuration: parent?.duration != null ? mt(parent.duration) : undefined };
}

function isMusicStem(asset: MediaAsset): boolean {
	return asset.neural?.effect === "ai.separate" && asset.neural?.label === "Music";
}

function separatedVoice(assets: MediaAsset[], element: AiInput): MediaAsset | undefined {
	return aiStepsOf(assets, element).findLast((asset) => asset.neural?.effect === "ai.separate");
}

function musicCompanions(editor: EditorCore, assets: MediaAsset[], clip: AiInput, voice: MediaAsset) {
	const tracks = editor.scenes.getActiveScene().tracks;
	const audio = tracks.audio.flatMap((track) => track.elements.flatMap((element) =>
		element.sourceType === "upload" && element.id !== clip.id ? [{ trackId: track.id, elementId: element.id, element }] : []));
	const linked = audio.filter(({ element }) => element.separatedMusic?.clipId === clip.id && element.separatedMusic.voiceMediaId === voice.id);
	if (linked.length) return linked;
	// The older Separate tool created an unmarked stem. Only recover the pairing when exactly one clip and stem match.
	const source = voice.neural?.sourceId;
	const params = JSON.stringify(Object.entries(voice.neural?.params ?? {}).sort());
	const matches = audio.filter(({ element }) => {
		if (element.separatedMusic || element.startTime !== clip.startTime || element.duration !== clip.duration) return false;
		const info = assets.find((asset) => asset.id === element.mediaId)?.neural;
		return info?.label === "Music" && info.effect === voice.neural?.effect && info.sourceId === source &&
			JSON.stringify(Object.entries(info.params).sort()) === params;
	});
	if (matches.length !== 1) return [];
	const anotherOwner = [tracks.main, ...tracks.overlay, ...tracks.audio].some((track) =>
		track.elements.some((element) => element.id !== clip.id && element.startTime === clip.startTime &&
			isEffectClip(element) && separatedVoice(assets, element)?.id === voice.id));
	return anotherOwner ? [] : matches;
}

/** The voice and its companion music change together in the same timeline command. */
function commitBakedClip(
	editor: EditorCore, trackId: string, element: AiInput, patch: AiClipPatch, reversed: boolean, music?: MediaAsset, insertCompanion = false,
): boolean {
	const next = { ...element, ...patch } as AiInput;
	const updates = [{ trackId, elementId: element.id, patch: withTrackerTiming(element, patch, reversed) }];
	const commands: Command[] = [];
	if (next.type !== "image") {
		const assets = editor.media.getAssets();
		const previousVoice = separatedVoice(assets, element);
		const nextVoice = separatedVoice(assets, next);
		const wasBypassed = Boolean(previousVoice && previousVoice.id === element.aiOff);
		const bypassed = Boolean(nextVoice && nextVoice.id === next.aiOff);
		if (previousVoice?.id !== nextVoice?.id || wasBypassed !== bypassed) {
			const paired = previousVoice ? musicCompanions(editor, assets, element, previousVoice) : [];
			if (!nextVoice) {
				if (paired.length) commands.push(new DeleteElementsCommand({ elements: paired.map(({ trackId, elementId }) => ({ trackId, elementId })) }));
			} else {
				const link = { clipId: element.id, voiceMediaId: nextVoice.id, bypassed };
				for (const companion of paired) {
					const current = companion.element;
					const currentAsset = assets.find((asset) => asset.id === current.mediaId);
					// A moved or mixed stem keeps its own edits. Only replace the file of the generated stem itself.
					const media = music && currentAsset?.neural?.label === "Music" ? mediaPatch(current, music, 0, current.aiOff) : {};
					updates.push({ trackId: companion.trackId, elementId: companion.elementId, patch: { ...media, separatedMusic: link } });
				}
				if (music && insertCompanion && paired.length === 0) {
					commands.push(new InsertElementCommand({ element: musicElement(next, music, link), placement: { mode: "auto" } }));
				}
			}
		}
	}
	commands.unshift(new UpdateElementsCommand({ updates }));
	if (commands.length > 1) commands.push(new SelectClip({ trackId, elementId: element.id }));
	editor.command.execute({ command: commands.length === 1 ? commands[0] : new BatchCommand(commands) });
	const updated = findElement(editor, trackId, element.id);
	return isEffectClip(updated) && updated.mediaId === next.mediaId && updated.aiOff === next.aiOff;
}

function showMedia(trackId: string, element: AiInput, to: MediaAsset, offset: number, aiOff: string | undefined, reversed = false): boolean {
	const editor = EditorCore.getInstance();
	const patch = mediaPatch(element, to, offset, aiOff, reversed);
	if (element.type === "video" && reversed) patch.reversed = reversedLinkFor(editor.media.getAssets(), element, to.id);
	return commitBakedClip(editor, trackId, element, patch, reversed);
}

async function rebuildAiStep({ editor, trackId, element, asset, step }: Parameters<AiStepRebuilder>[0]): Promise<AiRunOutcome | null> {
	const info = step.neural;
	if (info?.effect === "ai.cleanup" && (element.type === "image" || element.type === "video")) {
		const { rebuildCleanup } = await import("@/cleanup/run");
		return rebuildCleanup(editor, element, asset, info);
	}
	if (info?.effect === STABILIZE_EFFECT && element.type === "video" && isStabilizeLevel(info.params.level)) {
		const { renderStabilizeStage } = await import("@/motion/client");
		return renderStabilizeStage(element, asset, info.params.level);
	}
	if (info?.effect === REVERSE_EFFECT && element.type === "video") {
		const { renderReverseStage } = await import("@/motion/client");
		return renderReverseStage(element, asset);
	}
	const effect = info ? neuralEffect(info.effect) : undefined;
	if (!info || !effect) return null;
	const values = { ...info.params };
	const options: AiRunOptions = { detached: true };
	if (element.type === "image") {
		if (effect.family === "background") return runOnPhoto(editor, trackId, element, asset, values, options);
		if (QUALITY_GROUP.has(effect.family)) return runQualityOnPhoto(editor, trackId, element, asset, values, options);
		return null;
	}
	return canRun(FAMILIES[effect.family], element)
		? runOnClip(editor, { trackId, element, asset }, effect, values, options)
		: null;
}

const editingAiChains = new Set<string>();

type AiChainStage = (clip: AiInput, source: MediaAsset) => Promise<AiRunOutcome | null>;

async function changeAiChain({
	editor, trackId, element, source, timing, stages, keepLastOff, insertCompanion,
}: {
	editor: EditorCore;
	trackId: string;
	element: AiInput;
	source: MediaAsset;
	timing: SourceTimeMap;
	stages: AiChainStage[];
	keepLastOff: boolean;
	insertCompanion: boolean;
}): Promise<boolean> {
	const context = clipContext(editor, trackId, element);
	if (!context) return false;
	const key = `${context.projectId}|${context.sceneId}|${element.id}`;
	if (editingAiChains.has(key)) {
		toast("AI effects are already being updated on this clip");
		return false;
	}
	editingAiChains.add(key);
	try {
		let result = source;
		let reversed = timing.reversed;
		let touchedReverse = reversed;
		let patch = mediaPatch(element, source, timing.offset, undefined, reversed);
		let music: MediaAsset | undefined;
		for (const runStage of stages) {
			if (!context.current()) return false;
			const outcome = await runStage({ ...element, ...patch } as AiInput, result);
			if (!outcome) return false;
			patch = { ...patch, ...outcome.patch };
			result = outcome.result;
			if (outcome.music) music = outcome.music;
			if (result.motionProxy?.reverse) {
				reversed = !reversed;
				touchedReverse = true;
			}
		}
		const current = context.current();
		if (!current || !editor.media.getAssets().some((asset) => asset.id === result.id)) return false;
		if (keepLastOff) {
			const parentId = result.neural?.sourceId ?? result.motionProxy?.of;
			const previous = editor.media.getAssets().find((asset) => asset.id === parentId);
			if (!previous) return false;
			const invert = Boolean(result.motionProxy?.reverse);
			patch = { ...patch, ...mediaPatch({ ...element, ...patch } as AiInput, previous, invert ? result.motionProxy!.b : result.neural?.offset ?? 0, result.id, invert) };
			if (invert) reversed = !reversed;
		}
		if (current.type === "video" && touchedReverse) patch.reversed = reversedLinkFor(editor.media.getAssets(), current, patch.mediaId ?? current.mediaId);
		return commitBakedClip(editor, trackId, current, patch, reversed, music, insertCompanion);
	} catch (error) {
		toast.error(error instanceof Error ? error.message : "Couldn't update the clip's AI effects");
		return false;
	} finally {
		editingAiChains.delete(key);
	}
}

function replaceEarlierAiStep(
	editor: EditorCore,
	trackId: string,
	element: AiInput,
	effect: NeuralEffect,
	runReplacement: AiChainStage,
): Promise<boolean> | null {
	const sameTool = (step: MediaAsset) => {
		const family = step.neural ? neuralEffect(step.neural.effect)?.family : undefined;
		return family && (effect.family === "quality" ? QUALITY_GROUP.has(family) : family === effect.family);
	};
	const steps = aiStepsOf(editor.media.getAssets(), element);
	const index = steps.findIndex(sameTool);
	if (index < 0 || (index === steps.length - 1 && !element.aiOff)) return null;
	return replaceBakedStep(editor, trackId, element, steps[index].id, runReplacement, sameTool, rebuildAiStep, effect.family === "separate");
}

function replaceBakedStep(
	editor: EditorCore,
	trackId: string,
	element: AiInput,
	stepId: string | undefined,
	replacement?: AiChainStage,
	dropLater: (step: MediaAsset) => unknown = () => false,
	rebuild: AiStepRebuilder = rebuildAiStep,
	insertCompanion = false,
): Promise<boolean> {
	const assets = assetsForClip(editor.media.getAssets(), element);
	const steps = aiStepsOf(assets, element);
	const index = steps.findIndex((step) => step.id === stepId);
	if (stepId && index < 0) return Promise.resolve(false);
	const shown = assets.find((asset) => asset.id === element.mediaId);
	const source = index < 0 ? shown : assets.find((asset) => asset.id === steps[index].neural?.sourceId);
	if (!source || !shown) return Promise.resolve(false);
	const timing = timeInto(assets, shown, source);
	if (!timing) return Promise.resolve(false);
	const later = index < 0 ? [] : steps.slice(index + 1).filter((step) => !dropLater(step));
	return changeAiChain({
		editor, trackId, element, source, timing,
		stages: [...(replacement ? [replacement] : []), ...later.map((step): AiChainStage => (clip, asset) => rebuild({ editor, trackId, element: clip, asset, step }))],
		keepLastOff: Boolean(element.aiOff && later.at(-1)?.id === element.aiOff),
		insertCompanion,
	});
}

function applyVideoEffect(editor: EditorCore, target: Target, effect: NeuralEffect, values: ParamValues, onJob?: (id: string) => void) {
	const { trackId, element } = target;
	const replacement = replaceEarlierAiStep(editor, trackId, element, effect, (clip, asset) =>
		canRun(FAMILIES[effect.family], clip) ? runOnClip(editor, { trackId, element: clip, asset }, effect, values, { detached: true, onJob }) : Promise.resolve(null));
	if (replacement) return replacement;
	return runOnClip(editor, target, effect, values, { onJob });
}

function applyPhotoEffect(editor: EditorCore, trackId: string, element: ImageElement, asset: MediaAsset, family: "quality" | "background", values: ParamValues, onJob?: (id: string) => void) {
	const run = family === "quality" ? runQualityOnPhoto : runOnPhoto;
	const replacement = replaceEarlierAiStep(editor, trackId, element, effectFor(family, values), (clip, source) =>
		clip.type === "image" ? run(editor, trackId, clip, source, values, { detached: true, onJob }) : Promise.resolve(null));
	return replacement ?? run(editor, trackId, element, asset, values, { onJob });
}

/** Rebuild the downstream effects away from the live timeline. Only the finished clip patch goes into undo history. */
export async function removeAiStep(trackId: string, elementId: string, stepId: string, rebuild: AiStepRebuilder = rebuildAiStep): Promise<boolean> {
	const editor = EditorCore.getInstance();
	const element = findElement(editor, trackId, elementId);
	return isEffectClip(element) ? replaceBakedStep(editor, trackId, element, stepId, undefined, undefined, rebuild) : false;
}

export async function applyStabilizationStep(trackId: string, element: VideoElement, level: StabilizeLevel): Promise<boolean> {
	const editor = EditorCore.getInstance();
	const step = aiStepsOf(editor.media.getAssets(), element).find((asset) => asset.neural?.effect === STABILIZE_EFFECT);
	if (step?.neural?.params.level === level) {
		return element.aiOff === step.id ? toggleAiResult(trackId, element.id) : false;
	}
	return replaceBakedStep(editor, trackId, element, step?.id, async (clip, asset) => {
		if (clip.type !== "video") return null;
		const { renderStabilizeStage } = await import("@/motion/client");
		return renderStabilizeStage(clip, asset, level);
	});
}

/** Inspector → the last AI effect's eye: off shows the media it was made from, on shows the result again. */
export function toggleAiResult(trackId: string, elementId: string): boolean {
	const editor = EditorCore.getInstance();
	const element = findElement(editor, trackId, elementId);
	if (!isEffectClip(element)) return false;
	const assets = assetsForClip(editor.media.getAssets(), element);
	const shown = assets.find((a) => a.id === element.mediaId);
	if (!shown) return false;
	if (element.aiOff) {
		const result = assets.find((a) => a.id === element.aiOff);
		const back = result ? timeInto(assets, result, shown) : null;
		if (!result || !back) return false;
		return showMedia(trackId, element, result, back.reversed ? back.offset : -back.offset, undefined, back.reversed);
	}
	const source = shown.neural?.scope !== "media" && !isMusicStem(shown) && shown.neural && assets.find((a) => a.id === shown.neural?.sourceId);
	if (!source) return false;
	return showMedia(trackId, element, source, shown.neural?.offset ?? 0, shown.id, Boolean(shown.motionProxy?.reverse));
}

/** Properties → "Use original": the clip goes back to the user's own media (one undo step). */
export function restoreOriginal(trackId: string, elementId: string): boolean {
	const editor = EditorCore.getInstance();
	const element = findElement(editor, trackId, elementId);
	if (!isEffectClip(element)) return false;
	const assets = assetsForClip(editor.media.getAssets(), element);
	const asset = assets.find((a) => a.id === element.mediaId);
	if (!asset) return false;
	const root = originalOf(assets, asset);
	if (!root && !element.aiOff) return false;
	const map = root ? timeInto(assets, asset, root.original) : null;
	if (root && !map) return false;
	return showMedia(trackId, element, root?.original ?? asset, map?.offset ?? 0, undefined, map?.reversed);
}

type MediaSoundFamily = "voiceEnhance" | "separate" | "voiceChange";
const runningMediaTools = new Set<string>();

/** Media tools keep their input files and results in the project that launched the batch. */
export async function processMediaFiles(projectId: string, files: readonly MediaAsset[], familyId: MediaSoundFamily): Promise<void> {
	const editor = EditorCore.getInstance();
	const active = () => editor.project.getActiveOrNull()?.metadata.id === projectId;
	if (!active()) return;
	const all = [...new Map(files.filter((asset) => asset.file.size > 0 && (asset.type === "audio" || (asset.type === "video" && asset.hasAudio !== false))).map((asset) => [asset.id, asset])).values()];
	const key = (asset: MediaAsset) => `${projectId}|${familyId}|${asset.id}`;
	const picked = all.filter((asset) => !runningMediaTools.has(key(asset)));
	if (!picked.length) return;
	for (const asset of picked) runningMediaTools.add(key(asset));

	const family = FAMILIES[familyId];
	const label = describe(family, {});
	const controller = new AbortController();
	const { signal } = controller;
	let serverJob: string | null = null;
	const cancelServerJob = (id: string) => {
		void fetch(`${BASE}/jobs/${id}`, { method: "DELETE", headers: { "X-Studio": "1" } }).catch(() => {});
	};
	const cancel = () => {
		if (signal.aborted) return;
		controller.abort();
		if (serverJob) cancelServerJob(serverJob);
	};
	const stop = editor.project.subscribe(() => {
		if (!active()) cancel();
	});
	const jobId = jobCenter.start({ kind: "other", title: label, stage: "Sending the clip", progress: 0, tab: "media", cancel });
	const errors: string[] = [];

	try {
		const engine = family.id === "separate" ? await separationEngine() : undefined;
		for (const [index, asset] of picked.entries()) {
			if (signal.aborted) break;
			serverJob = null;
			try {
				const params: Record<string, string | number> = { ...helperOptions(family, {}), kind: "audio", ...(engine ? { engine } : {}) };
				const length = asset.duration ?? 0;
				const keyFor = (quality: string) => sha([VERSION, asset.id, asset.file.size, family.op, JSON.stringify(Object.entries(params).sort()), "0.000", length.toFixed(3), quality].join("|"));
				const key = await keyFor("");
				const musicKey = family.id === "separate" ? await keyFor("music") : null;
				if (musicKey) params.musicKey = musicKey;
				const missingVoice = !await cachedResult(editor, projectId, key, "media");
				const missingMusic = Boolean(musicKey && !await cachedResult(editor, projectId, musicKey, "media"));
				if (missingVoice || missingMusic) {
					await processOnServer({
						source: asset, effect: { op: family.op, name: label }, params, key, start: 0, length, signal,
						report: (progress, stage) => jobCenter.update(jobId, { progress: (index + progress) / picked.length, stage }),
						onServerJob: (id) => {
							serverJob = id;
							if (signal.aborted) cancelServerJob(id);
						},
					});
					serverJob = null;
					if (signal.aborted) break;
					const names = family.id === "separate" ? separationNames(asset.name) : null;
					const info: NeuralAssetInfo = { effect: family.id, key, label, scope: "media", params: {}, sourceId: asset.id, originalId: asset.neural?.originalId ?? asset.id, offset: 0 };
					if (missingVoice) {
						const file = await download(key, names?.voiceFile ?? `${baseName(asset.name)} · ${label}.m4a`, true, signal);
						if (signal.aborted) break;
						await addResult(editor, projectId, file, info);
					}
					if (musicKey && missingMusic && !signal.aborted) {
						const file = await download(musicKey, names?.musicFile ?? `${baseName(asset.name)} · Music.m4a`, true, signal);
						if (signal.aborted) break;
						await addResult(editor, projectId, file, { ...info, key: musicKey, label: "Music" });
					}
				}
				jobCenter.update(jobId, { progress: (index + 1) / picked.length });
			} catch (error) {
				if (error instanceof Cancelled) cancel();
				if (signal.aborted) break;
				errors.push(`${asset.name}: ${error instanceof Error ? error.message : label}`);
			}
		}
		if (signal.aborted) jobCenter.cancelled(jobId);
		else if (errors.length) jobCenter.fail(jobId, errors.join("\n"));
		else jobCenter.finish(jobId, t("Ready"));
	} catch (error) {
		if (signal.aborted) jobCenter.cancelled(jobId);
		else jobCenter.fail(jobId, error instanceof Error ? error.message : label);
	} finally {
		stop();
		for (const asset of picked) runningMediaTools.delete(key(asset));
	}
}
