// Extend clip (WISHES 115): the run. The frame the viewer shows at the playhead (the clip with its colour and crop and
// what lies under it, nothing above) — or, for a model that continues a video, the clip's last seconds up to that
// frame — goes to the picked image-to-video model with the prompt and the length; the press of the button is the
// user's permission for the timeline: when the job is done the piece lands as chosen (./place.ts, one undo step) and
// is in Media too. While it runs the job shows on the clip (./on-clip.tsx).
import { toast } from "sonner";
import type { GenerationBackend } from "@/ai/generation-backend";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
	activePointBackend,
	type PointInput,
	type PointJob,
	pointModels,
	pointUpload,
	quotePoint,
	resultToMedia,
	usePoint,
} from "@/cloud/client";
import { SplitElementsCommand } from "@/commands/timeline/element/split-elements";
import { EditorCore } from "@/core";
import { t } from "@/i18n";
import { jobCenter } from "@/jobs/store";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildScene } from "@/services/renderer/scene-builder";
import { VideoCache } from "@/services/video-cache/service";
import type { SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { isTrackLocked } from "@/timeline/track-lock";
import { generateUUID } from "@/utils/id";
import { type MediaTime, roundFrameTicks, TICKS_PER_SECOND } from "@/wasm";
import { type ExtendModel, extendRows } from "./models";
import {
	ExtendPlaceCommand,
	type ExtendJoin,
	extendPoint,
	extensionHead,
} from "./place";

export { type ExtendModel, modelLengths, startLength } from "./models";

export type ClipRef = { trackId: string; elementId: string };

/** The longest tail of the clip a continuing model gets (seconds). */
const TAIL_SECONDS = 5;
/** The longest side of the frame sent (pixels): enough for any image-to-video model, small to send. */
const FRAME_SIDE = 1920;

// ───────────────────────── the models ─────────────────────────

export async function loadExtendModels(
	withClip: boolean,
	backend: GenerationBackend = activePointBackend(),
): Promise<ExtendModel[]> {
	const [image, extend] = await Promise.all([
		pointModels("video", "image", backend),
		withClip
			? pointModels("video", "extend", backend).catch(() => [])
			: Promise.resolve([]),
	]);
	return extendRows(image, extend, withClip);
}

// ───────────────────────── the clip and its point ─────────────────────────

const frameTicks = () => {
	const fps = EditorCore.getInstance().project.getActiveOrNull()?.settings.fps;
	return fps
		? (TICKS_PER_SECOND * fps.denominator) / fps.numerator
		: TICKS_PER_SECOND / 30;
};

function clipIn(tracks: SceneTracks | undefined, ref: ClipRef): TimelineElement | null {
	if (!tracks) return null;
	for (const track of [tracks.main, ...tracks.overlay]) {
		if (track.id !== ref.trackId) continue;
		const e = (track.elements as TimelineElement[]).find(
			(x) => x.id === ref.elementId,
		);
		return e && (e.type === "video" || e.type === "image") ? e : null;
	}
	return null;
}

export function findClip(ref: ClipRef): TimelineElement | null {
	return clipIn(EditorCore.getInstance().scenes.getActiveSceneOrNull()?.tracks, ref);
}

/** A clip Extend works on: a video or a photo clip. */
export const canExtend = (e: TimelineElement | null | undefined): boolean =>
	!!e && (e.type === "video" || e.type === "image");

/** The clip ⌘K / the command means: the selected video or photo clip, else the one under the playhead (top first). */
export function extendTarget(): ClipRef | null {
	const editor = EditorCore.getInstance();
	const sel = editor.selection.getSelectedElements().find((r) => !!findClip(r));
	if (sel) return sel;
	const tracks = editor.scenes.getActiveScene().tracks;
	const now = editor.playback.getCurrentTime() as number;
	for (const track of [...tracks.overlay, tracks.main]) {
		const e = (track.elements as TimelineElement[]).find(
			(x) =>
				canExtend(x) &&
				now >= (x.startTime as number) &&
				now < (x.startTime as number) + (x.duration as number),
		);
		if (e) return { trackId: track.id, elementId: e.id };
	}
	return null;
}

/** Where the piece would start and which moment is sent, for the clip now. */
export function pointOf(clip: TimelineElement) {
	const editor = EditorCore.getInstance();
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	const now = editor.playback.getCurrentTime() as number;
	const playhead = fps ? roundFrameTicks({ ticks: now, fps }) : now;
	return extendPoint({
		start: clip.startTime as number,
		duration: clip.duration as number,
		playhead,
		frame: frameTicks(),
	});
}

/** Seconds of the tail a continuing model gets: up to TAIL_SECONDS of the clip before the sent moment. */
export function tailSecondsOf(clip: TimelineElement, frameAt: number): number {
	const played =
		(frameAt + frameTicks() - (clip.startTime as number)) / TICKS_PER_SECOND;
	return Math.max(0, Math.min(TAIL_SECONDS, played));
}

/** The video clip can give its tail (a file, played forward). */
export const hasTail = (clip: TimelineElement | null): clip is VideoElement =>
	!!clip && clip.type === "video" && !clip.reversed;

// ───────────────────────── what is sent ─────────────────────────

/** The tracks the viewer draws for this clip: its own and those under it — nothing above. */
export function tracksUpTo(tracks: SceneTracks, trackId: string): SceneTracks {
	const index = tracks.overlay.findIndex((t) => t.id === trackId);
	return { ...tracks, overlay: index < 0 ? [] : tracks.overlay.slice(index) };
}

/** The frame the viewer shows at `at` (ticks) for this clip's track and those under it, as a JPEG. */
async function frameOf(ref: ClipRef, at: number): Promise<Blob> {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	if (!project) throw new Error(t("Open a project first."));
	const { canvasSize, fps, background } = project.settings;
	const scene = buildScene({
		tracks: tracksUpTo(editor.scenes.getActiveScene().tracks, ref.trackId),
		mediaAssets: editor.media.getAssets(),
		duration: editor.timeline.getTotalDuration() || 1,
		canvasSize,
		background,
	} as Parameters<typeof buildScene>[0]);
	const renderer = new CanvasRenderer({
		width: canvasSize.width,
		height: canvasSize.height,
		fps,
		videoCache: new VideoCache(),
	});
	const scale = Math.min(
		1,
		FRAME_SIDE / Math.max(canvasSize.width, canvasSize.height),
	);
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(canvasSize.width * scale);
	canvas.height = Math.round(canvasSize.height * scale);
	try {
		if (!(await renderer.renderToCanvas({
			node: scene,
			time: at as MediaTime,
			targetCanvas: canvas,
		}))) throw new Error(t("Wait for the current export to finish."));
	} finally {
		renderer.videoCache.clearAll();
	}
	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, "image/jpeg", 0.95),
	);
	if (!blob)
		throw new Error(
			t("The frame couldn't be read. Move the playhead by a frame."),
		);
	return blob;
}

/** The clip's tail up to the sent moment, as a piece of its file (seconds of the source). */
async function tailOf(
	clip: VideoElement,
	frameAt: number,
	seconds: number,
): Promise<{ id: string; seconds: number }> {
	const asset = EditorCore.getInstance()
		.media.getAssets()
		.find((a) => a.id === clip.mediaId);
	if (!asset?.file)
		throw new Error(
			t(
				"This clip's file isn't on this Mac. Pick a model that starts from the frame.",
			),
		);
	const sec = (ticks: number) => ticks / TICKS_PER_SECOND;
	const srcAt = (clipTicks: number) =>
		sec(clip.trimStart as number) +
		getSourceTimeAtClipTime({
			clipTime: sec(clipTicks),
			retime: clip.retime,
			duration: sec(clip.duration as number),
		});
	const endClip =
		Math.min(
			frameAt + frameTicks(),
			(clip.startTime as number) + (clip.duration as number),
		) - (clip.startTime as number);
	const to = srcAt(endClip);
	const from = Math.max(
		srcAt(0),
		srcAt(Math.max(0, endClip - seconds * TICKS_PER_SECOND)),
	);
	const sent = await pointUpload(asset.file, "video", {
		from,
		length: Math.max(0.5, to - from),
	});
	return { id: sent.id, seconds: sent.seconds ?? to - from };
}

/** The request without its files: what the price is asked for. */
export function extendInput(
	m: ExtendModel,
	prompt: string,
	seconds: number,
	tail: number,
): PointInput {
	return {
		kind: "video",
		backend: m.api === "wavespeed" ? "wavespeed" : "modal",
		mode: m.continues ? "extend" : "image",
		model: m.id,
		prompt: prompt.trim(),
		duration_seconds: seconds,
		...(m.continues
			? { reference_video_duration_seconds: Math.max(1, Math.round(tail)) }
			: { reference_count: 1 }),
	};
}

export async function quoteExtend(
	m: ExtendModel,
	prompt: string,
	seconds: number,
	tail: number,
) {
	return quotePoint(extendInput(m, prompt || " ", seconds, tail));
}

// ───────────────────────── the runs ─────────────────────────

export interface ExtendRun {
	/** The generation's id (cloud/client.ts). */
	jobId: string;
	ref: ClipRef;
	projectId: string;
	sceneId: string;
	source: TimelineElement;
	join: ExtendJoin;
	at: number;
	cut: boolean;
	/** Seconds asked for, and the tail sent (a continuing model). */
	asked: number;
	tail: number;
	model: string;
	state: "running" | "landing" | "failed";
	error?: string;
}

interface ExtendState {
	/** The clip whose popover is open. */
	open: ClipRef | null;
	runs: ExtendRun[];
	/** The last choices (kept for the next popover). */
	model?: string;
	seconds?: number;
	join: ExtendJoin;
	setOpen: (ref: ClipRef | null) => void;
	remember: (
		patch: Partial<Pick<ExtendState, "model" | "seconds" | "join">>,
	) => void;
}

export const useExtend = create<ExtendState>()(
	persist(
		(set) => ({
			open: null,
			runs: [],
			join: "push",
			setOpen: (open) => set({ open }),
			remember: (patch) => set(patch),
		}),
		{
			name: "gaziyav-extend",
			partialize: (s) => ({ model: s.model, seconds: s.seconds, join: s.join }),
		},
	),
);

const patchRun = (jobId: string, patch: Partial<ExtendRun>) =>
	useExtend.setState((s) => ({
		runs: s.runs.map((r) => (r.jobId === jobId ? { ...r, ...patch } : r)),
	}));
const dropRun = (jobId: string) =>
	useExtend.setState((s) => ({
		runs: s.runs.filter((r) => r.jobId !== jobId),
	}));

/** Opens the small window at the clip (the right-click menu, ⌘K). */
export function openExtend(ref?: ClipRef | null) {
	const target = ref ?? extendTarget();
	if (!target || !findClip(target)) {
		toast(t("Put the playhead on a video or photo clip"));
		return;
	}
	useExtend.getState().setOpen(target);
}

const starting = new Map<string, Promise<void>>();

/** One extension at a time for the same clip, including while the frame and upload are prepared. */
export async function startExtend(options: Parameters<typeof submitExtend>[0]): Promise<void> {
	const { ref } = options;
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	if (!projectId || !sceneId) throw new Error(t("Open a project first."));
	const key = JSON.stringify([projectId, sceneId, ref.trackId, ref.elementId]);
	const existing = starting.get(key);
	if (existing) return existing;
	if (useExtend.getState().runs.some((run) => run.projectId === projectId && run.sceneId === sceneId && run.ref.elementId === ref.elementId && run.state !== "failed")) return;
	const run = submitExtend(options);
	starting.set(key, run);
	try {
		await run;
	} finally {
		starting.delete(key);
	}
}

async function submitExtend({
	ref,
	model,
	prompt,
	seconds,
	join,
	allowed,
	onQuoteChanged,
	signal,
}: {
	ref: ClipRef;
	model: ExtendModel;
	prompt: string;
	seconds: number;
	join: ExtendJoin;
	allowed?: number;
	onQuoteChanged?: (cost: number) => void;
	signal?: AbortSignal;
}): Promise<void> {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActive().metadata.id;
	const sceneId = editor.scenes.getActiveScene().id;
	const clip = findClip(ref);
	if (!clip)
		throw new Error(t("The clip is gone. Right-click a clip on the timeline."));
	const check = () => {
		signal?.throwIfAborted();
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId || findClip(ref) !== clip) {
			throw new Error(t("The clip changed during preparation. Try again from the timeline."));
		}
		if (isTrackLocked(editor.timeline.getTrackById({ trackId: ref.trackId }))) throw new Error(t("The track is locked"));
	};
	check();
	const point = pointOf(clip);
	const continues = model.continues && hasTail(clip);
	const tailSec = continues ? tailSecondsOf(clip, point.frameAt) : 0;
	const base = extendInput({ ...model, continues }, prompt, seconds, tailSec);
	const quote = await quotePoint(base);
	const cap = base.backend === "wavespeed" ? allowed ?? quote.cost : undefined;
	check();
	let input: PointInput;
	let tail = 0;
	if (continues) {
		const sent = await tailOf(clip as VideoElement, point.frameAt, tailSec);
		tail = sent.seconds;
		const { reference_count: _r, ...rest } = base;
		input = {
			...rest,
			video_asset_ids: [sent.id],
			reference_video_duration_seconds: Math.max(1, Math.round(sent.seconds)),
		};
	} else {
		const frame = await frameOf(ref, point.frameAt);
		check();
		const id = (await pointUpload(frame, "image")).id;
		const {
			reference_count: _r,
			reference_video_duration_seconds: _v,
			...rest
		} = base;
		input = { ...rest, image_asset_ids: [id] };
	}
	check();
	if (cap !== undefined) {
		const exact = await quotePoint(input);
		check();
		if (exact.cost > cap + 1e-9) {
			onQuoteChanged?.(exact.cost);
			throw new Error(t("The price changed after checking the references. Confirm the new price to generate."));
		}
	}
	const job = await usePoint.getState().start(input, { projectId, sceneId, once: true, allowed: cap });
	if (signal?.aborted) {
		if (!job.same) await usePoint.getState().cancel(job.id);
		signal.throwIfAborted();
	}
	if (useExtend.getState().runs.some((run) => run.jobId === job.id && run.state !== "failed")) {
		throw new Error(t("This extension is already running. Wait for it before placing the same result again."));
	}
	useExtend.setState((s) => ({
		runs: [
			...s.runs.filter((run) => run.state !== "failed" || run.projectId !== projectId || run.sceneId !== sceneId || run.ref.elementId !== ref.elementId),
			{
				jobId: job.id,
				ref,
				projectId,
				sceneId,
				source: clip,
				join,
				at: point.at,
				cut: point.cut,
				asked: seconds,
				tail,
				model: model.title,
				state: "running",
			},
		],
	}));
	useExtend.getState().remember({ model: model.id, seconds, join });
	// the job shows on the clip (its percent over the clip, src/jobs/components/clip-progress.tsx) and is named for what it is
	jobCenter.update(`ai:${job.id}`, {
		title: t("Extend clip"),
		place: { elements: [ref.elementId] },
	});
	watch();
	// An already saved job may not emit any new cloud-store updates after reuse.
	const reused = useExtend.getState().runs.find((run) => run.jobId === job.id && run.state === "running");
	if (reused && job.state === "succeeded" && job.files.length) void land(reused, job);
	if (reused && job.state === "failed") {
		if (job.error === "Cancelled") dropRun(job.id);
		else patchRun(job.id, { state: "failed", error: job.error ?? t("The model didn't make the piece. Pick another model.") });
	}
}

/** The finished piece where it was chosen to go: one undo step; it is in Media already. */
async function land(run: ExtendRun, job: PointJob) {
	patchRun(run.jobId, { state: "landing" });
	const editor = EditorCore.getInstance();
	try {
		const asset = await resultToMedia(job);
		if (!useExtend.getState().runs.some((current) => current.jobId === run.jobId)) return;
		const isSameScene = editor.project.getActiveOrNull()?.metadata.id === run.projectId && editor.scenes.getActiveSceneOrNull()?.id === run.sceneId;
		if (!isSameScene || findClip(run.ref) !== run.source || isTrackLocked(editor.timeline.getTrackById({ trackId: run.ref.trackId }))) {
			toast(t("The timeline changed: the new piece is in the original project's Media."));
			dropRun(run.jobId);
			return;
		}
		const total = Math.max(0.1, Number(asset.duration) || run.asked);
		const head = extensionHead({
			resultSeconds: total,
			askedSeconds: run.asked,
			tailSeconds: run.tail,
		});
		const fps = editor.project.getActiveOrNull()?.settings.fps;
		const onFrame = (ticks: number) =>
			fps ? roundFrameTicks({ ticks, fps }) : Math.round(ticks);
		const sourceTicks = Math.round(total * TICKS_PER_SECOND);
		const headTicks = onFrame(head * TICKS_PER_SECOND);
		// whole frames, never past the file's end
		const frame = frameTicks();
		const length = Math.round(
			Math.max(1, Math.floor((sourceTicks - headTicks) / frame + 1e-6)) * frame,
		);
		const built = buildElementFromMedia({
			mediaId: asset.id,
			mediaType: "video",
			name: asset.name,
			duration: length as MediaTime,
			startTime: run.at as MediaTime,
		});
		const piece = {
			...built,
			id: generateUUID(),
			trimStart: headTicks,
			trimEnd: Math.max(0, sourceTicks - headTicks - length),
			sourceDuration: sourceTicks,
		} as unknown as TimelineElement;
		editor.command.execute({
			command: new ExtendPlaceCommand(
				{
					get: () => editor.scenes.getActiveScene().tracks,
					set: (next) => editor.timeline.updateTracks(next),
					split: (ref, at) => {
						new SplitElementsCommand({
							elements: [ref],
							splitTime: at as MediaTime,
						}).execute();
					},
				},
				{
					ref: run.ref,
					join: run.join,
					at: run.at,
					cut: run.cut,
					piece,
					newTrackId: generateUUID(),
				},
			),
		});
		dropRun(run.jobId);
	} catch (error) {
		patchRun(run.jobId, { state: "failed", error: (error as Error).message });
		toast.error((error as Error).message);
	}
}

let watching = false;

/** Follows the generations of the runs: a finished one lands, a refused one says why. */
function watch() {
	if (watching) return;
	watching = true;
	const check = (jobs: PointJob[]) => {
		for (const run of useExtend.getState().runs) {
			if (run.state !== "running") continue;
			const job = jobs.find((j) => j.id === run.jobId);
			if (!job) {
				dropRun(run.jobId);
				continue;
			}
			if (job.state === "succeeded" && job.files.length) void land(run, job);
			else if (job.state === "failed") {
				if (job.error === "Cancelled") dropRun(run.jobId);
				else {
					patchRun(run.jobId, {
						state: "failed",
						error:
							job.error ??
							t("The model didn't make the piece. Pick another model."),
					});
					toast.error(
						job.error ??
							t("The model didn't make the piece. Pick another model."),
					);
				}
			}
		}
	};
	usePoint.subscribe((s, prev) => {
		if (s.jobs !== prev.jobs) check(s.jobs);
	});
	const editor = EditorCore.getInstance();
	const checkClips = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const scenes = editor.scenes.getScenes();
		if (!editor.scenes.getActiveSceneOrNull()) return;
		for (const run of useExtend.getState().runs) {
			if (run.state === "running" && projectId === run.projectId && !clipIn(scenes.find((scene) => scene.id === run.sceneId)?.tracks, run.ref)) stopExtend(run.jobId);
		}
	};
	editor.scenes.subscribe(checkClips);
	checkClips();
	check(usePoint.getState().jobs);
}

/** Stops a running extension (nothing more is billed for it where the service allows). */
export function stopExtend(jobId: string) {
	void usePoint
		.getState()
		.cancel(jobId)
		.catch((e) => toast.error((e as Error).message));
	dropRun(jobId);
}

export const dismissExtend = dropRun;
