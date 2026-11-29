// What every node runner shares: the editor, a node's input as a Media asset (and its piece), the studio job a runner
// follows (with Stop), results into Media of the project the press started in — never onto the timeline.
import { soundPiece } from "@/agent/tools";
import { EditorCore } from "@/core";
import { useFal } from "@/fal/client";
import { apiOf, type FalModel } from "@/fal/models";
import { jobCenter } from "@/jobs/store";
import type { MediaAsset } from "@/media/types";
import { type JobState, studioApi, uploadOnce } from "@/studio/client/api";
import { importToMedia, isActiveProject } from "@/studio/client/editor-bridge";
import type { NodeOutput, PortType } from "../model";
import type { StepCtl } from "../engine";
import type { RunCtl } from "../types";

export const editor = () => EditorCore.getInstance();

export const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function aborted(signal: AbortSignal) {
	if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
}

export const budgetOf = (ctl: RunCtl): number | undefined => (ctl as StepCtl).budgetUsd;

/** A Media asset of the open project by id, or a plain sentence when it is gone. */
export function assetOf(mediaId: string | undefined): MediaAsset {
	const asset = mediaId ? editor().media.getAssets().find((a) => a.id === mediaId) : undefined;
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

export const activeIs = (projectId: string) => !projectId || isActiveProject(editor(), projectId);

/** Why the service picked for this job in Settings cannot run now (no key), or undefined. */
export function keyProblem(model: Pick<FalModel, "api">): string | undefined {
	const s = useFal.getState().status;
	if (!s) return undefined;
	const api = apiOf(model as FalModel);
	if (api === "own") return undefined;
	const has = api === "kie" ? s.kie.key : api === "argo" ? s.argo.key : s.key;
	return has ? undefined : "Add a key in Settings → Services";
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
	const stop = () => void studioApi.cancel(job.id).catch(() => {});
	const center = jobCenter.start({ kind: o.kind ?? "other", title: o.title, stage: "Starting", cancel: stop });
	ctl.signal.addEventListener("abort", stop, { once: true });
	const t0 = Date.now();
	let shown = 0;
	let misses = 0;
	let s = job;
	try {
		while (s.status === "running") {
			await new Promise((r) => setTimeout(r, 700));
			aborted(ctl.signal);
			try {
				s = await studioApi.job(job.id);
				misses = 0;
			} catch (e) {
				if (++misses >= 5) throw e;
				continue;
			}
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
		if ((e as Error)?.name === "AbortError") jobCenter.update(center, { status: "cancelled", cancel: undefined });
		else jobCenter.fail(center, (e as Error).message);
		throw e;
	} finally {
		ctl.signal.removeEventListener("abort", stop);
	}
}

/** A studio job saved on a node, after a reload: its state, or null when the server no longer knows it. */
export async function studioJobOrNull(id: string | undefined): Promise<JobState | null> {
	if (!id) return null;
	try {
		return await studioApi.job(id);
	} catch {
		return null;
	}
}

/** An input file on the studio side (memoised per session, by place on disk when it is one). */
export async function studioFile(asset: MediaAsset, ctl: Pick<RunCtl, "onStage">, stage = "Sending the clip"): Promise<{ fileId: string; duration: number; hasAudio: boolean; hasVideo: boolean }> {
	ctl.onStage(stage, 0);
	return uploadOnce(`media:${asset.id}`, asset.file, (p) => ctl.onStage(stage, p));
}

/** A piece of a sound (or of a clip's sound) as a mono 44.1 kHz WAV: Claude's own (agent/tools.ts). */
export { soundPiece };

/** A sound input (a sound, or a clip's own sound; whole or its piece) as a studio file id. */
export async function soundFileId(o: NodeOutput, ctl: Pick<RunCtl, "onStage">): Promise<{ fileId: string; seconds: number }> {
	const asset = assetOf(o.mediaId);
	ctl.onStage("Sending the sound", 0);
	const up = o.trim ? await soundPiece(asset, o.trim).then((file) => uploadOnce(`voice-piece:${asset.id}:${o.trim?.from.toFixed(3)}:${o.trim?.length.toFixed(3)}`, file)) : await uploadOnce(`media:${asset.id}`, asset.file, (p) => ctl.onStage("Sending the sound", p));
	if (!up.hasAudio) throw new Error("This file has no sound");
	return { fileId: up.fileId, seconds: up.duration || o.trim?.length || asset.duration || 0 };
}
