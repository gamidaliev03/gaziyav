import { toast } from "sonner";
import { create } from "zustand";
import { UpdateElementsCommand } from "@/commands/timeline";
import { EditorCore } from "@/core";
import { jobCenter } from "@/jobs/store";
import { clipSourceRange } from "@/motion/client";
import { requireModel } from "@/ondevice/client";
import { followJob, studioApi, uploadOnce } from "@/studio/client/api";
import { addResult, clipContext } from "@/neural/apply";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import type { MediaAsset } from "@/media/types";
import type { NeuralAssetInfo } from "@/services/storage/types";
import { encodeCleanupMarks, readCleanupMarks, cleanupSourceTime, cleanupCacheKey } from "./recipe";
import type { JobState } from "@/studio/server/jobs";
import type { ImageElement, TimelineElement, VideoElement } from "@/timeline";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import { t } from "@/i18n";

/** What the user marked on one frame: clicks (0–1 of the frame; 1 = the object, 0 = keep) and a brush stroke. */
export interface CleanupMarks {
	/** Seconds in the media file of the frame that was marked. */
	at: number;
	points: Array<[number, number, 0 | 1]>;
	/** PNG, white = remove, the frame's size (or null). */
	brush: Blob | null;
}

type Target = VideoElement | ImageElement;

interface CleanupState {
	running: Record<string, { stage: string; progress: number; cancel: () => void }>;
}
export const useCleanupStore = create<CleanupState>(() => ({ running: {} }));

const setRunning = (id: string, value: CleanupState["running"][string] | null) =>
	useCleanupStore.setState((s) => {
		const running = { ...s.running };
		if (value) running[id] = value;
		else delete running[id];
		return { running };
	});

const sec = (t: number) => mediaTimeToSeconds({ time: t as never });

export function locate(editor: EditorCore, elementId: string): { trackId: string; clip: Target } | null {
	const t = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!t) return null;
	for (const track of [t.main, ...t.overlay]) {
		const el = (track.elements as TimelineElement[]).find((e) => e.id === elementId);
		if (el?.type === "video" || el?.type === "image") return { trackId: track.id, clip: el };
	}
	return null;
}

/** The media-file second shown at the playhead (inside the clip), or the clip's first frame. */
export function markedSecond(editor: EditorCore, clip: Target): number {
	if (clip.type !== "video") return 0;
	const [s0, s1] = clipSourceRange(clip);
	const into = Math.max(0, Math.min(clip.duration, editor.playback.getCurrentTime() - clip.startTime));
	return Math.min(s1, s0 + sec(getSourceTimeAtClipTime({ clipTime: into, retime: clip.retime, duration: clip.duration })));
}

async function post(path: string, body: unknown): Promise<JobState> {
	const res = await fetch(`/api/studio/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify(body) });
	const start = (await res.json().catch(() => null)) as (JobState & { error?: string }) | null;
	if (!res.ok || !start?.id) throw new Error(start?.error || "CleanUp didn't start");
	return start;
}

async function sendMarks(asset: MediaAsset | undefined, marks: CleanupMarks) {
	if (!asset?.file) throw new Error("This clip's file is missing from the project");
	const up = await uploadOnce(`media:${asset.id}`, asset.file);
	const brush = marks.brush ? (await uploadOnce(`cleanup-brush:${crypto.randomUUID()}`, new File([marks.brush], "brush.png", { type: "image/png" }))).fileId : undefined;
	return { asset, fileId: up.fileId, brushFileId: brush };
}

/**
 * The object's outline on the marked frame (an image URL to show over it) and how much of the frame it covers. The
 * first one gets the model, inside this very wait (`onStage`: «Downloading the model · 450 MB · 12 %»).
 */
export async function previewObject(elementId: string, marks: CleanupMarks, onStage?: (stage: string) => void, signal?: AbortSignal, expectedMediaId?: string): Promise<{ url: string; area: number }> {
	const editor = EditorCore.getInstance();
	const at = locate(editor, elementId);
	if (!at || (expectedMediaId && expectedMediaId !== at.clip.mediaId)) throw new Error(t("The clip changed during CleanUp. Select the object again."));
	// Marks belong to the original project, scene, clip range and File, not
	// just an ID which can be reused after project switch or relink.
	const context = clipContext(editor, at.trackId, at.clip);
	const asset = editor.media.getAssets().find((a) => a.id === at.clip.mediaId);
	const requireCurrent = () => {
		signal?.throwIfAborted();
		if (!context?.current()) throw new Error(t("The clip changed during CleanUp. Select the object again."));
	};
	requireCurrent();
	await requireModel("cleanup", { signal, onProgress: (_f, label) => onStage?.(label) });
	onStage?.("Finding the object");
	requireCurrent();
	const { fileId, brushFileId } = await sendMarks(asset, marks);
	requireCurrent();
	const start = await post("jobs/cleanup-preview", { fileId, at: marks.at, points: marks.points, brushFileId });
	const cancel = () => { void studioApi.cancel(start.id).catch(() => {}); };
	if (signal?.aborted) cancel();
	signal?.addEventListener("abort", cancel, { once: true });
	let done: JobState;
	try {
		signal?.throwIfAborted();
		done = await followJob(start.id, () => signal?.throwIfAborted(), signal);
	} finally {
		signal?.removeEventListener("abort", cancel);
	}
	requireCurrent();
	if (done.status !== "done") throw new Error(done.error || "Couldn't find the object");
	const r = done.result as { fileId: string; area: number };
	return { url: studioApi.fileUrl(r.fileId), area: r.area };
}

/** The output belongs to this clip's effect stack. Only the caller commits the final timeline change. */
async function renderCleanup(editor: EditorCore, projectId: string, clip: Target, asset: MediaAsset, marks: CleanupMarks, stillCurrent?: () => unknown) {
	const elementId = clip.id;
	if (useCleanupStore.getState().running[elementId]) throw new Error(t("CleanUp is already running on this clip."));
	const controller = new AbortController();
	let serverJob: string | null = null;
	const cancel = () => {
		controller.abort();
		if (serverJob) void studioApi.cancel(serverJob).catch(() => {});
	};
	const center = jobCenter.start({ kind: "other", title: "CleanUp", stage: "Preparing", cancel, place: { elements: [elementId] } });
	const raw = (stage: string, progress: number) => {
		setRunning(elementId, { stage, progress, cancel });
		jobCenter.update(center, { stage, progress });
	};
	// A first-use download fills the first 30 %; the work after it fills the rest, so the bar never goes back.
	let floor = 0;
	const report = (stage: string, progress: number) => raw(stage, floor + (1 - floor) * progress);
	raw("Preparing", 0);
	try {
		const video = clip.type === "video";
		const [s0, s1] = video ? clipSourceRange(clip) : [0, 0];
		const from = video ? Math.max(0, Math.min(s0, marks.at) - 0.5) : 0;
		const to = video ? Math.min(asset.duration ?? Math.max(s1, marks.at) + 0.5, Math.max(s1, marks.at) + 0.5) : 0;
		const params = await encodeCleanupMarks(marks, cleanupSourceTime(editor.media.getAssets(), asset, marks.at));
		const key = await cleanupCacheKey(asset.id, from, to, params);
		const finish = (made: MediaAsset, offset: number, total: number) => {
			controller.signal.throwIfAborted();
			if (stillCurrent && !stillCurrent()) {
				const message = t("The clip changed during CleanUp. Select the object again.");
				jobCenter.finish(center, message);
				toast(message);
				return null;
			}
			const trimStart = Math.max(0, s0 - offset);
			const patch = {
				mediaId: made.id, aiOff: undefined,
				...(video && {
					trimStart: mediaTimeFromSeconds({ seconds: trimStart }),
					trimEnd: mediaTimeFromSeconds({ seconds: Math.max(0, total - trimStart - (s1 - s0)) }),
					sourceDuration: mediaTimeFromSeconds({ seconds: total }),
				}),
			};
			jobCenter.finish(center, t("Object removed"));
			return { result: made, patch };
		};
		const cached = editor.media.getAssets().find((item) => item.neural?.key === key && item.file?.size);
		if (cached?.neural) return finish(cached, cached.neural.offset, cached.duration ?? to - from);
		await requireModel("cleanup", {
			signal: controller.signal,
			onProgress: (f, label) => {
				floor = 0.3 * f;
				raw(label, floor);
			},
		});
		report("Sending the clip", 0.02);
		const { fileId, brushFileId } = await sendMarks(asset, marks);
		if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
		const start = await post("jobs/cleanup", { fileId, from, to, at: marks.at, points: marks.points, brushFileId });
		serverJob = start.id;
		if (controller.signal.aborted) {
			await studioApi.cancel(start.id).catch(() => {});
			controller.signal.throwIfAborted();
		}
		const done = await followJob(start.id, (s) => {
			const stage = s.stages?.find((x) => x.status === "running");
			report(stage?.detail || stage?.title || "Working", (stage?.id === "clean" ? 0.08 : 0.04) + (stage?.progress ?? 0) * (stage?.id === "clean" ? 0.88 : 0.04));
		});
		if (done.status === "cancelled" || controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
		if (done.status !== "done") throw new Error(done.error || "CleanUp stopped");
		const result = done.result as { fileId: string; name: string; duration: number; from: number; photo: boolean };
		report("Adding the result", 0.97);
		const file = await studioApi.fetchFile(result.fileId, result.name, result.photo ? "image/png" : "video/mp4");
		controller.signal.throwIfAborted();
		const made = await addResult(editor, projectId, file, {
			scope: "clip", effect: "ai.cleanup", key, label: t("Remove objects"), params,
			sourceId: asset.id, originalId: asset.neural?.originalId ?? asset.id, offset: result.from,
		});
		return finish(made, result.from, made.duration ?? result.duration);
	} catch (error) {
		const e = error as Error;
		if (e.name === "AbortError" || controller.signal.aborted) {
			jobCenter.cancelled(center);
			return null;
		}
		jobCenter.fail(center, e.message);
		toast.error(e.message);
		return null;
	} finally {
		setRunning(elementId, null);
	}
}


export async function cleanupClip(elementId: string, marks: CleanupMarks, expectedMediaId?: string): Promise<boolean> {
	const editor = EditorCore.getInstance();
	const at = locate(editor, elementId);
	if (!at || (expectedMediaId && at.clip.mediaId !== expectedMediaId)) return false;
	const context = clipContext(editor, at.trackId, at.clip);
	const asset = editor.media.getAssets().find((a) => a.id === at.clip.mediaId);
	if (!context || !asset?.file || useCleanupStore.getState().running[elementId]) return false;
	const outcome = await renderCleanup(editor, context.projectId, at.clip, asset, marks, context.current);
	if (!outcome) return false;
	if (!context.current()) {
		toast(t("The clip changed during CleanUp. Select the object again."));
		return false;
	}
	editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ trackId: at.trackId, elementId, patch: outcome.patch }] }) });
	toast.success(t("Object removed"));
	return true;
}

export async function rebuildCleanup(editor: EditorCore, clip: Target, source: MediaAsset, info: NeuralAssetInfo) {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return null;
	const marks = readCleanupMarks(info.params, editor.media.getAssets(), source);
	return renderCleanup(editor, projectId, clip, source, marks);
}
