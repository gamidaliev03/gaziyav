// Motion jobs from the editor: the clip's media is sent to the local server once, the native helper tracks /
// reverses / interpolates (progress in the job center, the header chip and the Dock; Cancel stops it), and the
// result lands in the project as one ⌘Z. The clip's original media is only read — never changed or removed.
import { defaultTrackerSmoothing } from "./tracker";
import { EditorCore } from "@/core";
import { jobCenter } from "@/jobs/store";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { aiStepsOf, applyStabilizationStep, clipContext, mediaPatch, removeAiStep, toggleAiResult } from "@/neural/apply";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import { followJob, studioApi, uploadOnce, type JobState } from "@/studio/client/api";
import type { MediaAssetData, NeuralAssetInfo } from "@/services/storage/types";
import { whenStored } from "@/media/store-tracker";
import type { VideoElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { frameRateToFloat } from "@/fps/utils";
import { addTracker, applyReframe, applyReverse, locate, updateTracker, type AspectId } from "./commands";
import { clipSourceSeconds, makeFollowResolver, trackerCanvasPoint } from "./follow";
import { smoothFactorFor, SMOOTH_VERSION } from "./smooth";
import { isStabilizeLevel, MOTION_RENDER_VERSION, REVERSE_EFFECT, stabilizationInfo, STABILIZE_EFFECT, type StabilizeLevel } from "./stabilization";
import { type MotionJobKind, useMotionStore } from "./store";
import type { Tracker, TrackerFx, TrackerKind } from "./types";

type ProxyMeta = NonNullable<MediaAssetData["motionProxy"]>;

interface TrackResult {
	frame: [number, number];
	fps: number;
	samples: number[][];
}

interface RenderResult {
	fileId: string;
	name: string;
	mime?: string;
	neural?: boolean;
}

class Cancelled extends Error {}

async function post<T>(path: string, body: unknown): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`/api/studio/${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-Studio": "1" },
			body: JSON.stringify(body),
		});
	} catch {
		throw new Error("Gaziyav's local server is not responding. Restart Gaziyav.");
	}
	const data = await res.json().catch(() => null);
	if (!res.ok) throw new Error(data?.error || `Request failed (HTTP ${res.status})`);
	return data as T;
}

/** Ticks → seconds (computed spans of a speed ramp are not whole ticks). */
const secs = (t: number) => t / TICKS_PER_SECOND;

function editor() {
	return EditorCore.getInstance();
}

function clipAndAsset(elementId: string): { clip: VideoElement; asset: MediaAsset } {
	const at = locate(editor(), elementId);
	if (!at || at.element.type !== "video") throw new Error("Select a video clip on the timeline");
	const clip = at.element as VideoElement;
	const asset = editor().media.getAssets().find((m) => m.id === clip.mediaId);
	if (!asset?.file) throw new Error("This clip's media file is missing from the project");
	return { clip, asset };
}

/** Seconds of the media the clip shows: [start, end]. */
export function clipSourceRange(clip: VideoElement): [number, number] {
	const s0 = secs(clip.trimStart);
	return [s0, s0 + secs(getSourceTimeAtClipTime({ clipTime: clip.duration, retime: clip.retime, duration: clip.duration }))];
}

function projectFps(): number {
	const fps = editor().project.getActiveOrNull()?.settings.fps;
	const f = fps ? frameRateToFloat(fps) : 30;
	return Number.isFinite(f) && f > 0 ? f : 30;
}

function baseName(name: string): string {
	return name.replace(/\.[a-z0-9]{2,4}$/i, "");
}

/**
 * One job: upload (once per media file), start on the server, follow, then `onResult`. Errors are shown in the job
 * center and on the clip's panel unless `quiet` (the caller handles them); Cancel → null.
 */
async function runJob<T>({
	key,
	kind,
	elementId,
	title,
	asset,
	start,
	onResult,
	quiet = false,
	need,
}: {
	need?: string;
	key: string;
	kind: MotionJobKind;
	elementId: string;
	title: string;
	asset: MediaAsset;
	start: (fileId: string) => Promise<JobState>;
	onResult: (result: T, isCancelled: () => boolean) => Promise<string | void> | string | void;
	quiet?: boolean;
}): Promise<T | null> {
	const store = useMotionStore.getState();
	if (store.jobs[key]?.status === "running") return null;
	let serverJob: string | null = null;
	let cancelled = false;
	let userCancelled = false;
	const stop = () => {
		cancelled = true;
		if (serverJob) void studioApi.cancel(serverJob).catch(() => {});
	};
	/** The Cancel button (a replaced render is stopped with `stop`, and may restart). */
	const cancel = () => {
		userCancelled = true;
		stop();
	};
	const centerId = jobCenter.start({ kind: "other", title, stage: "Preparing the clip", cancel });
	store.setJob({ key, kind, elementId, title, status: "running", stage: "Preparing the clip", cancel, need, stop });
	const report = (stage: string | undefined, progress: number | undefined) => {
		jobCenter.update(centerId, { stage, progress });
		useMotionStore.getState().patchJob(key, { stage, progress });
	};
	try {
		const upload = await uploadOnce(`motion:${asset.id}`, asset.file, (p) => report("Preparing the clip", p));
		if (cancelled) throw new Cancelled();
		const job = await start(upload.fileId);
		serverJob = job.id;
		if (cancelled) {
			stop();
			throw new Cancelled();
		}
		const final = await followJob(job.id, (s) => {
			const stage = s.stages.find((x) => x.status === "running") ?? s.stages.find((x) => x.status === "pending");
			report(stage?.detail ? `${stage.title} — ${stage.detail}` : stage?.title, stage?.progress);
		});
		if (cancelled || final.status === "cancelled") throw new Cancelled();
		if (final.status !== "done") throw new Error(final.error || `${title} failed`);
		report("Finishing", 1);
		const message = await onResult(final.result as T, () => cancelled);
		if (cancelled) throw new Cancelled();
		jobCenter.finish(centerId, message || "Done");
		useMotionStore.getState().removeJob(key);
		return final.result as T;
	} catch (error) {
		if (cancelled || error instanceof Cancelled) {
			jobCenter.cancelled(centerId);
			useMotionStore.getState().removeJob(key);
			if (need && userCancelled) useMotionStore.getState().setSkipped(elementId, need);
			return null;
		}
		const message = error instanceof Error ? error.message : String(error);
		if (quiet) {
			jobCenter.remove(centerId);
			useMotionStore.getState().removeJob(key);
			throw error;
		}
		jobCenter.fail(centerId, message);
		useMotionStore.getState().patchJob(key, { status: "error", error: message, cancel: undefined, progress: undefined });
		return null;
	}
}

const KIND_TITLE: Record<TrackerKind, string> = { face: "Face", object: "Object", subject: "Subject" };

/**
 * Tracks a face (auto, or the one nearest `point`), a subject (click) or an object (drawn box) over the clip,
 * forward and backward from the playhead. Adds the tracker to the clip (one ⌘Z) and returns it.
 */
export async function trackClip({
	elementId,
	kind,
	rect,
	point,
	fx,
	quiet = false,
	add = true,
	replace,
	direction = "both",
	jobKey,
	title,
}: {
	elementId: string;
	kind: TrackerKind;
	rect?: [number, number, number, number];
	point?: [number, number];
	fx?: TrackerFx;
	quiet?: boolean;
	/** false: return the tracker without adding it (the caller adds it in its own ⌘Z step). */
	add?: boolean;
	/** Re-track: new samples for this tracker (keeps its name, action and attached layers). */
	replace?: string;
	/** Re-track only after (forward) or before (backward) the playhead; the other side keeps its samples. */
	direction?: "both" | "forward" | "backward";
	jobKey?: string;
	title?: string;
}): Promise<Tracker | null> {
	const { clip, asset } = clipAndAsset(elementId);
	const atClip = locate(editor(), elementId);
	const context = atClip && clipContext(editor(), atClip.trackId, clip);
	if (!context) return null;
	const replacing = replace ? clip.trackers?.find((tracker) => tracker.id === replace) : undefined;
	if (replace && !replacing) return null;
	const [s0, s1] = clipSourceRange(clip);
	const clipStart = Math.max(0, s0 - 0.25);
	const clipEnd = Math.min(asset.duration ?? s1 + 0.25, s1 + 0.25);
	const at = Math.min(clipEnd, Math.max(clipStart, clipSourceSeconds(clip, editor().playback.getCurrentTime())));
	const start = direction === "forward" ? at : clipStart;
	const end = direction === "backward" ? at : clipEnd;
	let created: Tracker | null = null;
	await runJob<TrackResult>({
		key: jobKey ?? `track:${elementId}`,
		kind: "track",
		elementId,
		title: title ?? `Track ${KIND_TITLE[kind].toLowerCase()}`,
		asset,
		quiet,
		start: (fileId) => post<JobState>("jobs/track", { fileId, kind, start, end, at, rect, point }),
		onResult: (r) => {
			const current = context.current();
			if (!current) throw new Error("The clip changed while tracking. Track it again.");
			const old = replace ? current.trackers?.find((t) => t.id === replace) : undefined;
			if (replace && (!old || old.samples !== replacing?.samples)) throw new Error("The tracker changed while tracking. Track it again.");
			if (old) {
				// Only the re-tracked side changes: the samples on the other side of the playhead are kept.
				const eps = 1 / 240;
				const keep = old.samples.filter((row) => (direction === "forward" ? row[0] < at - eps : direction === "backward" ? row[0] > at + eps : false));
				const samples = [...keep, ...r.samples].sort((p, q) => p[0] - q[0]);
				updateTracker(editor(), elementId, old.id, { samples, frame: r.frame });
				created = { ...old, samples, frame: r.frame };
				return `${old.name} re-tracked (${r.samples.length} frames)`;
			}
			const n = (current.trackers ?? []).filter((t) => t.kind === kind).length + 1;
			const tracker: Tracker = {
				id: generateUUID(),
				name: `${KIND_TITLE[kind]} ${n}`,
				kind,
				samples: r.samples,
				frame: r.frame,
				smoothing: defaultTrackerSmoothing(kind),
				...(fx ? { fx } : {}),
			};
			if (add) {
				addTracker(editor(), elementId, tracker);
				useMotionStore.getState().select(elementId, tracker.id);
			}
			created = tracker;
			return `${tracker.name} tracked (${r.samples.length} frames)`;
		},
	});
	return created;
}

function activeProjectId(): string | null {
	return editor().project.getActiveOrNull()?.metadata.id ?? null;
}

/**
 * Adds a rendered file to the project the job was started in. When the user has opened another project
 * meanwhile, it is saved into its own project (found there next time) and `null` is returned: nothing is applied.
 */
const importingProxies = new Map<string, Promise<MediaAsset>>();

async function importProxy(file: File, meta: ProxyMeta, projectId: string | null, neural?: NeuralAssetInfo): Promise<MediaAsset | null> {
	const ed = editor();
	if (!projectId) throw new Error("No project is open");
	const key = JSON.stringify([projectId, meta.of, meta.a, meta.b, meta.m, meta.fps, meta.reverse, meta.v, neural?.key]);
	let storing = importingProxies.get(key);
	if (!storing) {
		storing = (async () => {
			const [processed] = await processMediaAssets({ files: [file] });
			if (!processed) throw new Error("The editor couldn't read the rendered file");
			const asset = { ...processed, origin: "result" as const, motionProxy: meta, neural };
			const added = await ed.media.addMediaAsset({ projectId, asset });
			if (!added) throw new Error("Not enough editor storage space. Free some disk space and retry.");
			return added;
		})();
		importingProxies.set(key, storing);
	}
	try {
		const added = await storing;
		return activeProjectId() === projectId ? added : null;
	} finally {
		if (importingProxies.get(key) === storing) importingProxies.delete(key);
	}
}

/** Render the reversed range without changing a live clip. */
export async function renderReverseStage(clip: VideoElement, asset: MediaAsset) {
	const ed = editor();
	const [s0, s1] = clipSourceRange(clip);
	const lookup = async (): Promise<MediaAsset | null> => {
		const match = ed.media.getAssets().find((candidate) => {
			const proxy = candidate.motionProxy;
			return proxy?.reverse && proxy.v === MOTION_RENDER_VERSION && proxy.of === asset.id && proxy.a <= s0 + 0.01 && proxy.b >= s1 - 0.01;
		});
		if (match) await whenStored(match.id);
		return match && ed.media.getAssets().some((candidate) => candidate.id === match.id) ? match : null;
	};
	const projectId = activeProjectId();
	let result = await lookup();
	if (!result) {
		const duration = asset.duration ?? s1;
		const a = duration <= 90 ? 0 : Math.max(0, s0 - 3);
		const b = duration <= 90 ? duration : Math.min(duration, s1 + 3);
		const finished = await runJob<RenderResult>({
			key: `reverse:${clip.id}`,
			kind: "reverse",
			elementId: clip.id,
			title: "Reverse",
			asset,
			start: (fileId) => post<JobState>("jobs/motion", { fileId, op: "reverse", start: a, end: b, name: `${baseName(asset.name)} · reversed` }),
			onResult: async (rendered, isCancelled) => {
				const file = await studioApi.fetchFile(rendered.fileId, rendered.name, rendered.mime ?? "video/mp4");
				if (isCancelled()) return;
				result = activeProjectId() === projectId ? await lookup() : null;
				if (result || isCancelled()) return;
				result = await importProxy(file, { of: asset.id, a, b, m: 1, fps: asset.fps ?? projectFps(), reverse: true, v: MOTION_RENDER_VERSION }, projectId);
			},
		});
		if (!finished) return null;
	}
	if (!result?.motionProxy || projectId !== activeProjectId()) return null;
	return { result, patch: mediaPatch(clip, result, result.motionProxy.b, undefined, true) };
}

export async function toggleReverse(elementId: string): Promise<boolean> {
	const ed = editor();
	const { clip, asset } = clipAndAsset(elementId);
	const at = locate(ed, elementId);
	const context = at && clipContext(ed, at.trackId, clip);
	if (!at || !context) return false;
	const link = reverseOf(clip);
	if (link && clip.reversed) return link.earlier ? removeAiStep(at.trackId, elementId, link.step.id) : toggleAiResult(at.trackId, elementId);
	if (link && !link.enabled) return toggleAiResult(at.trackId, elementId);
	const outcome = await renderReverseStage(clip, asset);
	const proxy = outcome?.result.motionProxy;
	if (!outcome || !proxy || !context.current()) return false;
	return applyReverse(ed, elementId, outcome.result, proxy.a, proxy.b, { back: !!clip.reversed });
}

export type { StabilizeLevel } from "./stabilization";

export function reverseOf(clip: VideoElement, assets = editor().media.getAssets()) {
	const steps = aiStepsOf(assets, clip);
	const step = steps.findLast((asset) => asset.neural?.effect === REVERSE_EFFECT);
	return step ? { step, enabled: clip.aiOff !== step.id, earlier: steps.at(-1)?.id !== step.id } : null;
}

export function stabilizeOf(clip: VideoElement, assets = editor().media.getAssets()) {
	const steps = aiStepsOf(assets, clip);
	const step = steps.find((asset) => asset.neural?.effect === STABILIZE_EFFECT);
	const level = step?.neural?.params.level;
	return step && isStabilizeLevel(level) ? { step, level, enabled: clip.aiOff !== step.id, earlier: steps.at(-1)?.id !== step.id } : null;
}

/** Render one stage. The caller commits the finished chain and its trims together. */
export async function renderStabilizeStage(clip: VideoElement, original: MediaAsset, level: StabilizeLevel) {
	const [s0, s1] = clipSourceRange(clip);
	const duration = original.duration ?? s1;
	const a = duration <= 90 ? 0 : Math.max(0, s0 - 3);
	const b = duration <= 90 ? duration : Math.min(duration, s1 + 3);
	const fps = original.fps ?? projectFps();
	const info = stabilizationInfo(original, level, a, b, fps);
	const lookup = async (): Promise<MediaAsset | null> => {
		const match = editor().media.getAssets().find((asset) => asset.neural?.key === info.key);
		if (match) await whenStored(match.id);
		return match && editor().media.getAssets().some((asset) => asset.id === match.id) ? match : null;
	};
	let steady = await lookup();
	if (!steady) {
		const projectId = activeProjectId();
		const finished = await runJob<RenderResult>({
			key: `stabilize:${clip.id}`,
			kind: "stabilize",
			elementId: clip.id,
			title: "Stabilize",
			asset: original,
			start: (fileId) => post<JobState>("jobs/motion", { fileId, op: "stabilize", level, start: a, end: b, name: `${baseName(original.name)} · stabilized` }),
			onResult: async (result, isCancelled) => {
				const file = await studioApi.fetchFile(result.fileId, result.name, result.mime ?? "video/mp4");
				if (isCancelled()) return;
				steady = activeProjectId() === projectId ? await lookup() : null;
				if (steady || isCancelled()) return;
				steady = await importProxy(file, { of: original.id, a, b, m: 1, fps, v: 0 }, projectId, info);
			},
		});
		if (!finished) return null;
	}
	return steady ? { result: steady, patch: mediaPatch(clip, steady, -a, undefined) } : null;
}

export async function setStabilize(elementId: string, level: StabilizeLevel | null): Promise<boolean> {
	const ed = editor();
	const at = locate(ed, elementId);
	if (!at || at.element.type !== "video") throw new Error("Select a video clip on the timeline");
	const clip = at.element;
	if (level) return applyStabilizationStep(at.trackId, clip, level);
	const link = stabilizeOf(clip);
	if (!link?.enabled) return false;
	return link.earlier ? removeAiStep(at.trackId, elementId, link.step.id) : toggleAiResult(at.trackId, elementId);
}

/** The smooth-motion file this clip needs right now, if it is missing (null = nothing to render). */
export function missingSmooth(clip: VideoElement, assets: MediaAsset[]): { factor: number; a: number; b: number } | null {
	if (!clip.retime?.smooth) return null;
	const factor = smoothFactorFor(clip.retime);
	if (factor <= 1) return null;
	const [s0, s1] = clipSourceRange(clip);
	const has = assets.some((m) => {
		const p = m.motionProxy;
		return p && !p.reverse && (p.v ?? 1) >= SMOOTH_VERSION && p.of === clip.mediaId && p.a <= s0 + 0.02 && p.b >= s1 - 0.02 && Math.abs(p.m - factor) / factor < 0.02;
	});
	if (has) return null;
	return { factor, a: s0, b: s1 };
}

export function smoothNeedKey(need: { factor: number; a: number; b: number }): string {
	return `${need.factor.toFixed(3)}:${need.a.toFixed(2)}:${need.b.toFixed(2)}`;
}

/** Renders the optical-flow file for the clip's current speed and range (kept in the project, cached). */
export async function renderSmooth(elementId: string): Promise<boolean> {
	const ed = editor();
	const { clip, asset } = clipAndAsset(elementId);
	const need = missingSmooth(clip, ed.media.getAssets());
	if (!need) return true;
	const key = `smooth:${elementId}`;
	const needKey = smoothNeedKey(need);
	const running = useMotionStore.getState().jobs[key];
	// Already rendering exactly this: nothing to do. Something else (speed/trim changed): restart.
	if (running?.status === "running" && running.need === needKey) return false;
	if (running?.status === "running") running.stop?.();
	const duration = asset.duration ?? need.b;
	const a = Math.max(0, need.a - 0.1);
	const b = Math.min(duration, need.b + 0.1);
	// The file is read at (source s − a) × m seconds, so it is written at the source's own frame rate.
	const fps = asset.fps && asset.fps > 0 ? asset.fps : projectFps();
	let ok = false;
	const projectId = activeProjectId();
	// Wait for a cancelled run to clear.
	for (let i = 0; i < 20 && useMotionStore.getState().jobs[key]?.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
	await runJob<RenderResult>({
		key,
		kind: "smooth",
		need: needKey,
		elementId,
		title: `Smooth slow motion ${need.factor >= 10 ? need.factor.toFixed(0) : need.factor.toFixed(1)}×`,
		asset,
		start: (fileId) =>
			post<JobState>("jobs/motion", { fileId, op: "smooth", start: a, end: b, factor: need.factor, fps, name: `${baseName(asset.name)} · smooth ${need.factor.toFixed(2)}x` }),
		onResult: async (r) => {
			const file = await studioApi.fetchFile(r.fileId, r.name, "video/mp4");
			const added = await importProxy(file, { of: asset.id, a, b, m: need.factor, fps, v: SMOOTH_VERSION }, projectId);
			if (!added) return "Smooth motion saved in its project";
			ok = true;
			return r.neural === false ? "Smooth motion ready (ffmpeg)" : "Smooth motion ready";
		},
	});
	return ok;
}

/**
 * Make Vertical / Reframe: keeps each clip's face (else its main subject) in frame on the new aspect with
 * smoothed position keyframes. Missing trackers are made first (face, then subject); one ⌘Z for everything.
 */
export async function reframeClips(elementIds: string[], aspect: AspectId | null): Promise<boolean> {
	const ed = editor();
	const targets = elementIds.flatMap((elementId) => {
		const found = locate(ed, elementId);
		if (found?.element.type !== "video") return [];
		const clip = found.element;
		const context = clipContext(ed, found.trackId, clip);
		return context ? [{ clip, context }] : [];
	});
	const canvas = ed.project.getActiveOrNull()?.settings.canvasSize;
	const plan: Array<{ elementId: string; tracker: Tracker | null; isNew?: boolean }> = [];
	const centerId = jobCenter.start({ kind: "other", title: aspect ? `Make ${aspect}` : "Reframe", stage: "Finding faces" });
	try {
		if (!targets.length) throw new Error("Select a video clip");
		for (const { clip, context } of targets) {
			if (!context.current()) throw new Error("The clip changed while finding subjects. Run Reframe again.");
			const elementId = clip.id;
			const selectedId = useMotionStore.getState().selected[elementId];
			let tracker =
				clip.trackers?.find((t) => t.id === selectedId) ??
				clip.trackers?.find((t) => t.kind === "face") ??
				clip.trackers?.find((t) => t.kind === "subject") ??
				clip.trackers?.[0] ??
				null;
			let isNew = false;
			if (!tracker) {
				jobCenter.update(centerId, { stage: `Finding the face in ${clip.name}` });
				tracker = await trackClip({ elementId, kind: "face", quiet: true, add: false }).catch(() => null);
				if (!tracker && context.current()) {
					jobCenter.update(centerId, { stage: `Finding the subject in ${clip.name}` });
					tracker = await trackClip({ elementId, kind: "subject", quiet: true, add: false }).catch(() => null);
				}
				isNew = !!tracker;
			}
			plan.push({ elementId, tracker, isNew });
		}
		if (ed.project.getActiveOrNull()?.settings.canvasSize !== canvas || targets.some(({ clip, context }) => {
			const live = context.current();
			return !live || live.trackers !== clip.trackers || live.params !== clip.params || live.animations !== clip.animations;
		})) throw new Error("The clip or canvas changed while finding subjects. Run Reframe again.");
		applyReframe(ed, plan, aspect);
		const found = plan.filter((p) => p.tracker).length;
		jobCenter.finish(centerId, found === plan.length ? "Reframed — the subject stays in frame" : `Reframed (${plan.length - found} clip(s) centred: nothing to follow)`);
		return true;
	} catch (error) {
		jobCenter.fail(centerId, error instanceof Error ? error.message : String(error));
		return false;
	}
}

/** Offset (canvas px) of a layer that follows a tracker, at a timeline second — for self-tests. */
function followOffset(elementId: string, seconds: number) {
	const ed = editor();
	const tracks = ed.scenes.getActiveSceneOrNull()?.tracks;
	const el = locate(ed, elementId)?.element;
	if (!tracks || !el?.follow) return null;
	const canvas = ed.project.getActiveOrNull()?.settings.canvasSize ?? { width: 1080, height: 1920 };
	return makeFollowResolver(tracks, canvas)(el.follow, Math.round(seconds * TICKS_PER_SECOND));
}

/** Canvas point (px from the centre) of a clip's first tracker at a timeline second — for self-tests. */
function trackerPoint(elementId: string, seconds: number) {
	const ed = editor();
	const clip = locate(ed, elementId)?.element as VideoElement | undefined;
	const tracker = clip?.trackers?.[0];
	if (!clip || !tracker) return null;
	const canvas = ed.project.getActiveOrNull()?.settings.canvasSize ?? { width: 1080, height: 1920 };
	return trackerCanvasPoint({ clip, tracker, timelineTicks: Math.round(seconds * TICKS_PER_SECOND), canvas });
}

if (typeof window !== "undefined") {
	(window as unknown as { __motion: unknown }).__motion = { trackClip, toggleReverse, renderSmooth, reframeClips, missingSmooth, followOffset, trackerPoint, store: useMotionStore };
}
