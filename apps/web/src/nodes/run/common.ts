// What every node runner shares: the editor, a node's input as a Media asset (and its piece), the studio job a runner
// follows (with Stop), results into Media of the project the press started in — never onto the timeline.
import { soundPiece } from "@/agent/tools";
import { EditorCore } from "@/core";
import { usePoint } from "@/cloud/client";
import { useFal } from "@/fal/client";
import type { FalModel } from "@/fal/models";
import { jobCenter } from "@/jobs/store";
import { downloadMediaFile } from "@/media/download-file";
import type { MediaAsset } from "@/media/types";
import { type JobState, studioApi, uploadOnce } from "@/studio/client/api";
import { importToMedia, isActiveProject } from "@/studio/client/editor-bridge";
import { storageService } from "@/services/storage/service";
import type { NodeOutput, PortType } from "../model";
import type { StepCtl } from "../engine";
import { onCancel, type RunCtl, StudioWaitStopped } from "../types";

export const editor = () => EditorCore.getInstance();

export const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function aborted(signal: AbortSignal) {
	if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
}

export function verifyRun(ctl: RunCtl): void {
	aborted(ctl.signal);
	if (ctl.stillCurrent && !ctl.stillCurrent()) throw new Error("An input changed during the run. Check the price and run again.");
}

export const budgetOf = (ctl: RunCtl): number | undefined => (ctl as StepCtl).budgetUsd;

/** A Media asset of the open project (the timeline's own media). */
export function assetOfOpen(mediaId: string | undefined): MediaAsset {
	const asset = mediaId ? editor().media.getAssets().find((a) => a.id === mediaId) : undefined;
	if (!asset?.file) throw new Error("A file was removed from Media. Pick it again.");
	return asset;
}

/**
 * A Media asset of the project the run was started in, by id: from that project's own storage when it is not the open
 * one (the user opened another project meanwhile — the file is not looked for in the open project's Media).
 */
export async function assetInProject(projectId: string, mediaId: string | undefined): Promise<MediaAsset> {
	if (!mediaId) throw new Error("A file was removed from Media. Pick it again.");
	if (!projectId || activeIs(projectId)) return assetOfOpen(mediaId);
	const asset = await storageService.loadMediaAsset({ projectId, id: mediaId });
	if (!asset?.file) throw new Error("A file was removed from Media. Pick it again.");
	return asset;
}

export const hasAsset = (mediaId: string | undefined): boolean => !!mediaId && editor().media.getAssets().some((a) => a.id === mediaId && !!a.file);

/** Seconds an input lasts: its piece, else its asset's length. */
export function secondsOf(o: NodeOutput | undefined): number | undefined {
	if (!o) return undefined;
	if (o.trim) return o.trim.length;
	if (o.seconds) return o.seconds;
	if (o.mediaId) return editor().media.getAssets().find((a) => a.id === o.mediaId)?.duration;
	return undefined;
}

/** What a run made, as the node's output (the engine sets sig). */
export function outputOf(type: PortType, asset: MediaAsset, extra: Partial<NodeOutput> = {}): NodeOutput {
	return { type, mediaId: asset.id, name: asset.name, ...(asset.duration ? { seconds: asset.duration } : {}), madeAt: Date.now(), sig: "", ...extra };
}

/** A result into Media of the project the press started in (another project open by then: saved there, as the panels do). */
export function toMedia(file: File, projectId: string, origin: "source" | "result" = "result"): Promise<MediaAsset> {
	return importToMedia(editor(), file, projectId || undefined, origin);
}

/** Consume a local Studio result before releasing its temporary download. */
export async function studioResultToMedia(fileId: string, name: string, type: string, projectId: string, signal?: AbortSignal, beforeImport?: () => void): Promise<MediaAsset> {
	let download: Awaited<ReturnType<typeof downloadMediaFile>>;
	try {
		if (signal?.aborted) throw new StudioWaitStopped();
		download = await downloadMediaFile({ url: studioApi.fileUrl(fileId), name, type, ...(signal && { signal }) });
	} catch (error) {
		// The accepted job already completed; stopping its download must not
		// discard that receipt or make Retry dispatch another paid request.
		if (signal?.aborted) throw new StudioWaitStopped();
		throw error;
	}
	try {
		// A buffered file may still arrive after Stop. Release any temporary
		// download without importing it. Once import has started, let it finish.
		if (signal?.aborted) throw new StudioWaitStopped();
		beforeImport?.();
		return await importToMedia(editor(), download.file, projectId, "result", undefined, !!download.release);
	} finally {
		await download.release?.().catch(() => {});
	}
}

export const activeIs = (projectId: string) => !projectId || isActiveProject(editor(), projectId);

/** Why the chosen service cannot run, if the connection status is known. */
export function keyProblem(model: Pick<FalModel, "api">): string | undefined {
	const fal = useFal.getState().status;
	if (model.api === "wavespeed") return fal?.wavespeed === false ? "Connect WaveSpeed first: Settings → Services." : undefined;
	const status = usePoint.getState().status;
	if (fal?.modal === false) return "Connect Modal first: Settings → Services.";
	return status?.backend === "modal" && (status.problem === "missing" || status.problem === "deploy") ? status.error ?? undefined : undefined;
}

export const mimeOfAudio = (name: string) => (/\.wav$/i.test(name) ? "audio/wav" : /\.mp3$/i.test(name) ? "audio/mpeg" : "audio/mp4");

/** POST to a studio job route (the same body the panels send). */
export async function startStudioJob(path: string, body: unknown): Promise<JobState> {
	const res = await fetch(`/api/studio/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify(body) });
	const data = await res.json().catch(() => null);
	if (!res.ok || !data?.id) throw new Error(data?.error || "The generator didn't start");
	return data as JobState;
}

/**
 * Follows a studio job to its end with the node's Stop: abort → the server job is cancelled. Stages go to the node and to
 * the job center (the header's job list shows node runs like any other).
 */
export async function followStudio(job: JobState, ctl: Pick<RunCtl, "signal" | "onStage">, o: { title: string; kind?: "voice" | "lipsync" | "other"; typical?: number } = { title: "AI" }): Promise<JobState> {
	// The Activity row and the node Stop both stop this exact receipt's local
	// wait; a repeated click must not send another DELETE. Server cancellation
	// is best effort: the receipt can still be picked up by an explicit Retry.
	const wait = new AbortController();
	const signal = wait.signal;
	let ended = false;
	const stop = () => {
		if (ended || signal.aborted) return;
		wait.abort();
		void studioApi.cancel(job.id).catch(() => {});
	};
	const center = jobCenter.start({ kind: o.kind ?? "other", title: o.title, stage: "Starting", cancel: stop });
	const offCancel = onCancel(ctl.signal, stop);
	const t0 = Date.now();
	let shown = 0;
	let misses = 0;
	let s = job;
	try {
		// A Start response can arrive already done after the person pressed Stop.
		if (s.status === "running" || s.status === "done") aborted(signal);
		while (s.status === "running") {
			await new Promise((r) => setTimeout(r, 700));
			aborted(signal);
			try {
				s = await studioApi.job(job.id, signal);
				misses = 0;
			} catch (e) {
				aborted(signal);
				if (++misses >= 5) throw e;
				continue;
			}
			// A buffered response can arrive after Stop. No more progress/pickup:
			// the catch below keeps running/done receipts, clears confirmed terminals.
			aborted(signal);
			const stage = s.stages?.find((x) => x.status === "running");
			const label = stage?.detail || stage?.title || "Working";
			const told = stage?.progress ?? 0;
			// the bar never goes back; a stage that tells nothing moves by the time such a job usually takes
			const guess = 0.9 * (1 - Math.exp(-(Date.now() - t0) / 1000 / (o.typical ?? 20)));
			shown = Math.max(shown, told > 0 ? told : guess);
			ctl.onStage(label, shown);
			jobCenter.update(center, { stage: label, progress: shown });
		}
		if (s.status === "cancelled") throw new DOMException("Cancelled", "AbortError");
		if (s.status !== "done") throw new Error(s.error || "The generator stopped");
		jobCenter.finish(center, "Ready");
		return s;
	} catch (e) {
		if ((s.status === "running" || s.status === "done") && (signal.aborted || (e as Error)?.name === "AbortError")) {
			// The service may still be finishing paid work, or a completed result
			// may have arrived after Stop. Keep the accepted receipt without pickup.
			jobCenter.update(center, { status: "cancelled", stage: "Stopped waiting. Retry checks the same job.", cancel: undefined });
			throw new StudioWaitStopped();
		}
		if ((e as Error)?.name === "AbortError") jobCenter.update(center, { status: "cancelled", cancel: undefined });
		else jobCenter.fail(center, (e as Error).message);
		throw e;
	} finally {
		ended = true;
		offCancel();
	}
}

/** A studio job saved on a node, after a reload: its state, or null when the server no longer knows it. */
export async function studioJobOrNull(id: string | undefined, signal?: AbortSignal): Promise<JobState | null> {
	if (!id) return null;
	try {
		const job = await studioApi.job(id, signal);
		// Restored completed jobs bypass followStudio, so guard pickup here too.
		// A late running state still goes through followStudio's cancel handler.
		if (job.status === "done" && signal?.aborted) throw new StudioWaitStopped();
		return job;
	} catch (e) {
		if (e instanceof Error && e.message.startsWith("Job not found")) return null;
		// Stop during the first status read must not erase a known receipt
		// just because the transport failed before polling began.
		if (signal?.aborted) throw new StudioWaitStopped();
		throw e;
	}
}

const fileKeys = new WeakMap<File, number>();
let nextFileKey = 0;
export function studioMediaKey(file: File): number {
	let key = fileKeys.get(file);
	if (key === undefined) {
		key = ++nextFileKey;
		fileKeys.set(file, key);
	}
	return key;
}

/** An input file on the studio side (memoised per session, by place on disk when it is one). */
export async function studioFile(asset: MediaAsset, ctl: Pick<RunCtl, "onStage">, stage = "Sending the clip"): Promise<{ fileId: string; duration: number; hasAudio: boolean; hasVideo: boolean }> {
	ctl.onStage(stage, 0);
	return uploadOnce(`node:media:${studioMediaKey(asset.file)}`, asset.file, (p) => ctl.onStage(stage, p));
}

/** A piece of a sound (or of a clip's sound) as a mono 44.1 kHz WAV: Claude's own (agent/tools.ts). */
export { soundPiece };

/** A sound input (a sound, or a clip's own sound; whole or its piece) as a studio file id. */
export async function soundFileId(o: NodeOutput, ctl: Pick<RunCtl, "onStage" | "projectId">): Promise<{ fileId: string; seconds: number }> {
	const asset = await assetInProject(ctl.projectId, o.mediaId);
	ctl.onStage("Sending the sound", 0);
	const key = studioMediaKey(asset.file);
	const trim = o.trim;
	const up = trim
		? await soundPiece(asset, trim).then((file) => uploadOnce(`node:voice-piece:${key}:${trim.from.toFixed(3)}:${trim.length.toFixed(3)}`, file))
		: await studioFile(asset, ctl, "Sending the sound");
	if (!up.hasAudio) throw new Error("This file has no sound");
	return { fileId: up.fileId, seconds: up.duration || o.trim?.length || asset.duration || 0 };
}
