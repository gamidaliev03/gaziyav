// AI → Generate: runs one generator job on the app's server (the picked voice model behind it), shows it in
// the job center with progress and Cancel, then keeps the result under its form. A paid take goes into Media at once
// (the project keeps recent results across restarts); it reaches the timeline only by the user's own act — the card's
// «Add to timeline», its drag or double-click, or the toast's button. Nothing is ever placed by this runner.
import { toast } from "sonner";
import { useCallback, useRef } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { takeOnce } from "@/media/source-result";
import type { MediaAsset } from "@/media/types";
import { scopedStorageKey } from "@/demo/flag";
import { EditorCore } from "@/core";
import { falChoice } from "@/fal/client";
import { jobCenter } from "@/jobs/store";
import { followJob, studioApi } from "@/studio/client/api";
import { importToMedia } from "@/studio/client/editor-bridge";
import { generateUUID } from "@/utils/id";
import type { JobState } from "@/studio/server/jobs";
import { confirmVoiceSpend } from "./voice-spend";

export type GeneratorKind = "voice";

const TITLE = { voice: "Voice-over" } as const;
/** The file type by its name: voices come as AAC (.m4a), with a voice effect as WAV. */
const mimeOf = (name: string) => (/\.wav$/i.test(name) ? "audio/wav" : /\.mp3$/i.test(name) ? "audio/mpeg" : "audio/mp4");

interface GenerateState {
	/** A run in progress: its stage and bar, and how to stop it (the model's download before the job, then the job). */
	running: Partial<Record<GeneratorKind, { jobId?: string; stage: string; progress: number; cancel?: () => void }>>;
	/** Finished results, newest first, until the user takes or discards them. */
	results: GenResult[];
}

export interface GenResult {
	/** The server's file id (also the preview: /api/studio/file/<id>). */
	id: string;
	kind: GeneratorKind;
	name: string;
	/** The project it was made in (each project lists its own takes). */
	projectId?: string;
	/** What made it, for the card's quiet line (model, voice, price). */
	meta?: string[];
	/** What was asked: «Another take» asks it again. */
	body?: Record<string, unknown>;
	/** Keep the reuse record even when the result card is hidden. */
	hidden?: boolean;
}

export const VOICE_RESULTS_STORAGE_KEY = scopedStorageKey("gaziyav.voice-results");
export const TOOL_DRAFTS_STORAGE_KEY = scopedStorageKey("gaziyav.tool-drafts");

export const useGenerateStore = create<GenerateState>()(
	persist((): GenerateState => ({ running: {}, results: [] }), {
		name: VOICE_RESULTS_STORAGE_KEY,
		partialize: (state) => ({ results: state.results }),
	}),
);

const assetIdOf = (r: GenResult) => `voice-result-${r.id}`;

export function resultUrl(r: GenResult) {
	const editor = EditorCore.getInstance();
	const local = editor.media.getAssets().find((asset) => asset.id === assetIdOf(r));
	return local?.url || `/api/studio/file/${r.id}`;
}

function voiceRecipe(body: Record<string, unknown>) {
	return JSON.stringify([body.model, body.speaker ?? "", body.trend ?? "", body.lang || "auto", String(body.style ?? "").trim(), String(body.text ?? "").replace(/\s+/g, " ").trim()]);
}

export function findVoiceResult(results: GenResult[], projectId: string, body: Record<string, unknown>) {
	const recipe = voiceRecipe(body);
	return results.findLast((entry) => entry.kind === "voice" && entry.projectId === projectId && entry.body && voiceRecipe(entry.body) === recipe);
}

export function voiceRecipeBody(body: Record<string, unknown>): Record<string, unknown> {
	const { maxUsd: _approved, expectedAccount: _account, ...recipe } = body;
	return recipe;
}

const useDrafts = create<{ values: Record<string, unknown> }>()(
	persist(() => ({ values: {} as Record<string, unknown> }), { name: TOOL_DRAFTS_STORAGE_KEY, partialize: (s) => ({ values: s.values }) }),
);

/** The open project's id: every tool's draft is the project's own (the checker, 28.11: the Voice-over text of one
 * project showed up in its copy, and typing there emptied the original's). */
const projectOf = (): string => {
	try {
		return EditorCore.getInstance().project.getActiveOrNull()?.metadata.id ?? "";
	} catch {
		return "";
	}
};

/** A duplicated project starts with its source's tool drafts and the Lipsync tool's clip drafts (keyed by its own id). */
export function copyToolDrafts(from: string, to: string) {
	const values = useDrafts.getState().values;
	const copied: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(values)) if (k.startsWith(`${from}:`)) copied[`${to}:${k.slice(from.length + 1)}`] = v;
	useDrafts.setState({ values: { ...values, ...copied } });
}
if (typeof window !== "undefined") {
	window.addEventListener("gz:project-duplicated", (e) => {
		const d = (e as CustomEvent<{ from: string; to: string }>).detail;
		if (d?.from && d.to) copyToolDrafts(d.from, d.to);
	});
}

/** Like useState for the generator forms, but kept while the AI tab is closed (a typed prompt was lost on a tab switch)
 * and SHARED by the tool's two places — the left panel and its own window draw the same form from the same values
 * (WISHES 125). The setter takes a value or an updater, like useState's. */
export function useDraft<T>(name: string, initial: T): [T, (value: T | ((current: T) => T)) => void] {
	const key = `${projectOf()}:${name}`;
	const value = useDrafts((s) => (key in s.values ? (s.values[key] as T) : initial));
	const first = useRef(initial);
	const set = useCallback(
		(next: T | ((current: T) => T)) =>
			useDrafts.setState((s) => {
				const cur = (key in s.values ? s.values[key] : first.current) as T;
				const v = typeof next === "function" ? (next as (c: T) => T)(cur) : next;
				return Object.is(v, cur) ? s : { values: { ...s.values, [key]: v } };
			}),
		[key],
	);
	return [value, set];
}

/** A result into the open project's Media (once). */
export function takeResult(r: GenResult): Promise<MediaAsset> {
	const editor = EditorCore.getInstance();
	const active = editor.project.getActiveOrNull()?.metadata.id;
	const projectId = r.projectId || active;
	if (!projectId) return Promise.reject(new Error("Open a project first."));
	return takeOnce(`gen:${projectId}:${r.id}`, async () => {
		const id = assetIdOf(r);
		const existing = projectId === editor.project.getActiveOrNull()?.metadata.id && editor.media.getAssets().find((asset) => asset.id === id);
		if (existing) return existing;
		const file = await studioApi.fetchFile(r.id, r.name, mimeOf(r.name));
		return importToMedia(editor, file, projectId, "result", id);
	});
}

export function discardResult(id: string) {
	useGenerateStore.setState((s) => ({ results: s.results.map((result) => result.id === id ? { ...result, hidden: true } : result) }));
}

function setRunning(kind: GeneratorKind, value: GenerateState["running"][GeneratorKind] | null) {
	useGenerateStore.setState((s) => {
		const running = { ...s.running };
		if (value) running[kind] = value;
		else delete running[kind];
		return { running };
	});
}

async function post(path: string, body: unknown): Promise<JobState> {
	const res = await fetch(`/api/studio/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify(body) });
	const data = await res.json().catch(() => null);
	if (!res.ok || !data?.id) throw new Error(data?.error || "The generator didn't start");
	return data as JobState;
}

/** Generates, keeps the result under its form and puts it into Media (never onto the timeline: `toMedia` hears of the
 * asset, e.g. to offer «Add to timeline»). Resolves with true when it was made. */
/** About how long a take takes on an M1-class Mac (the bar's pace while the generator tells nothing). */
const TYPICAL_SECONDS: Record<GeneratorKind, number> = { voice: 12 };

// Claude's calls wait their turn (several voices asked at once, while a generation runs in the background); the
// panel's button refuses instead, as it is disabled while one runs.
const turns: Partial<Record<GeneratorKind, Promise<unknown>>> = {};

export async function generate(
	kind: GeneratorKind,
	body: Record<string, unknown>,
	options?: {
		queue?: boolean;
		/** Cancels this invocation only, including its pending quote/approval and any accepted job. */
		signal?: AbortSignal;
		toMedia?: (asset: MediaAsset) => void;
		/** An explicit new take bypasses reuse. */
		again?: boolean;
		/** Why it wasn't made, for a caller that shows its own words (Claude's tools: «The voice wasn't made: …»). */
		onFail?: (reason: string) => void;
		/** What made it, kept on the result's card (model, voice, price). */
		meta?: string[];
	},
): Promise<boolean> {
	if (options?.signal?.aborted) return false;
	if (options?.queue) {
		const prev = turns[kind] ?? Promise.resolve();
		const mine = prev.catch(() => {}).then(async () => {
			while (useGenerateStore.getState().running[kind]) {
				if (options.signal?.aborted) return false;
				await new Promise((r) => setTimeout(r, 300));
			}
			return generate(kind, body, { ...options, queue: false });
		});
		turns[kind] = mine.catch(() => {});
		return mine;
	}
	/** Why it wasn't made: the caller that shows its own words (onFail) and the screen (a toast). Never lost. */
	const fail = (reason: string): false => {
		toast.error(reason);
		options?.onFail?.(reason);
		return false;
	};
	if (useGenerateStore.getState().running[kind]) {
		return fail(`${TITLE[kind]} is already being made: wait for it to finish, then send this again`);
	}
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) {
		return fail("no project is open");
	}
	body = { ...body, model: body.model || falChoice("tts").id };
	const original = !options?.again && findVoiceResult(useGenerateStore.getState().results, projectId, body);
	if (original) {
		try {
			const asset = await takeResult(original);
			if (options?.signal?.aborted) return false;
			useGenerateStore.setState((state) => ({ results: state.results.map((result) => result.id === original.id ? { ...result, hidden: false } : result) }));
			if (editor.project.getActiveOrNull()?.metadata.id === projectId) options?.toMedia?.(asset);
			return true;
		} catch (error) {
			return options?.signal?.aborted ? false : fail((error as Error).message);
		}
	}
	// First use: the model downloads right here, inside this progress, before anything else; the panel's Cancel (and
	// the job list's) stops that download, later the job.
	const download = new AbortController();
	let acceptedJobId: string | undefined;
	let cancelSent = false;
	const stopThisRun = () => {
		download.abort();
		if (acceptedJobId && !cancelSent) {
			cancelSent = true;
			void studioApi.cancel(acceptedJobId).catch(() => {});
		}
	};
	options?.signal?.addEventListener("abort", stopThisRun, { once: true });
	setRunning(kind, { stage: "Preparing", progress: 0, cancel: stopThisRun });
	const center = jobCenter.start({ kind: kind === "voice" ? "voice" : "other", title: TITLE[kind], stage: "Preparing", cancel: stopThisRun });
	try {
		if (options?.signal?.aborted) stopThisRun();
		download.signal.throwIfAborted();
		const floor = 0;
		const approved = await confirmVoiceSpend(body, { again: options?.again, signal: download.signal });
		if (!approved || editor.project.getActiveOrNull()?.metadata.id !== projectId) throw new DOMException("Stopped", "AbortError");
		download.signal.throwIfAborted();
		const start = await post(`jobs/generate-${kind}`, options?.again ? { ...approved, takeId: generateUUID() } : approved);
		acceptedJobId = start.id;
		// Keep the start response even after cancellation so this exact accepted job can be stopped.
		// Follow accepted work to its terminal state; an external provider may already be processing it.
		if (download.signal.aborted) stopThisRun();
		setRunning(kind, { jobId: start.id, stage: "Starting", progress: floor, cancel: stopThisRun });
		jobCenter.update(center, { cancel: stopThisRun });
		// The bar always moves and never goes back: a step that tells nothing of its progress (the voice) moves by the
		// time such a job usually takes (never past 90 %); the real figures take over once they are ahead.
		const t0 = Date.now();
		let shown = floor;
		const done = await followJob(start.id, (s) => {
			if (download.signal.aborted) return;
			const stage = s.stages?.find((x) => x.status === "running");
			const label = stage?.detail || stage?.title || "Working";
			const told = stage?.progress ?? 0;
			const guess = 0.9 * (1 - Math.exp(-(Date.now() - t0) / 1000 / TYPICAL_SECONDS[kind]));
			shown = Math.max(shown, floor + (1 - floor) * (told > 0 ? told : guess));
			setRunning(kind, { jobId: start.id, stage: label, progress: shown, cancel: stopThisRun });
			jobCenter.update(center, { stage: label, progress: shown });
		});
		download.signal.throwIfAborted();
		if (done.status === "cancelled") {
			jobCenter.update(center, { status: "cancelled", cancel: undefined });
			options?.onFail?.("it was stopped before it finished");
			return false;
		}
		if (done.status !== "done") throw new Error(done.error || "The generator stopped");
		const out = done.result as { fileId: string; name: string };
		// the take belongs to the project it was made in (not to the one open when it finished)
		const result: GenResult = { id: out.fileId, kind, name: out.name, projectId, meta: options?.meta, body: voiceRecipeBody(body) };
		useGenerateStore.setState((s) => ({ results: [result, ...s.results].slice(0, 30) }));
		jobCenter.finish(center, "Ready");
		let asset: MediaAsset;
		try {
			asset = await takeResult(result);
		} catch (error) {
			download.signal.throwIfAborted();
			const message = error instanceof Error ? error.message : String(error);
			jobCenter.fail(center, message);
			return fail(message);
		}
		download.signal.throwIfAborted();
		if (editor.project.getActiveOrNull()?.metadata.id === projectId) options?.toMedia?.(asset);
		return true;
	} catch (error) {
		const e = error as Error;
		if (download.signal.aborted || e?.name === "AbortError") {
			jobCenter.update(center, { status: "cancelled", cancel: undefined });
			options?.onFail?.("it was stopped before it finished");
			return false;
		}
		jobCenter.fail(center, e.message);
		return fail(e.message);
	} finally {
		options?.signal?.removeEventListener("abort", stopThisRun);
		setRunning(kind, null);
	}
}

export function cancelGenerate(kind: GeneratorKind) {
	const run = useGenerateStore.getState().running[kind];
	if (run?.cancel) run.cancel();
	else if (run?.jobId) void studioApi.cancel(run.jobId);
}
