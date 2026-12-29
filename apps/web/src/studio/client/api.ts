// Calls to the app's local pipeline server.
import type { SavedVoice } from "@/studio/server/my-voices";
import type { PublicSettings } from "@/studio/server/settings";
import type { JobState } from "@/studio/server/jobs";
import type { Preflight, Segment } from "@/studio/server/pipeline";
import type { YouTubeHit, YouTubeInfo } from "@/studio/server/youtube";
import type { LocalLipsyncStatus } from "@/studio/server/local-provider";
import type { GenerationConnection } from "@/ai/generation-backend";

export type { JobState, LocalLipsyncStatus, Preflight, PublicSettings, SavedVoice, Segment, YouTubeInfo };

export interface StudioState {
	settings: PublicSettings;
	voices: SavedVoice[];
	/** browsers: those a YouTube sign-in can be taken from (Add from a link). */
	tools: { ffmpeg: boolean; ytdlp: boolean; browsers?: string[]; localLipsync?: LocalLipsyncStatus };
}

const BASE = "/api/studio";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`${BASE}/${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), "X-Studio": "1" } });
	} catch (error) {
		if ((error as Error)?.name === "AbortError") throw error;
		throw new Error("Gaziyav's local server is not responding. Restart Gaziyav.");
	}
	const data = await res.json().catch(() => null);
	if (!res.ok) throw new Error(data?.error || `Request failed (HTTP ${res.status})`);
	return data as T;
}

const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
	request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

export const studioApi = {
	state: () => request<StudioState>("settings"),
	saveSettings: (patch: Record<string, unknown>) => post<StudioState>("settings", patch),
	checkKey: (field: string) => post<StudioState>("keys/check", { field }),
	renameVoice: (id: string, name: string) => post<StudioState>("voices/rename", { id, name }),
	deleteVoice: (id: string) => post<StudioState>("voices/delete", { id }),
	youtubeInfo: (url: string, signal?: AbortSignal) => post<YouTubeInfo>("youtube/info", { url }, signal),
	youtubeSearch: (query: string, signal?: AbortSignal) => post<YouTubeHit[]>("youtube/search", { query, count: 6 }, signal),
	/** The pre-flight: the checks and THE price (`total` = voice still to make + lipsync). No sound yet: `estimate` + `voice`. */
	preflight: (body: { video?: Segment; audioFileId?: string; estimate?: { seconds: number; length?: number; side?: number; fps?: number }; voice?: { chars: number; clone?: boolean; model?: string; text?: string; voiceId?: string; language?: string }; voiceOnly?: boolean; model: string; fit?: "loop" | "speed" | "pad" | "pingpong" | "freeze" | "cut"; kie?: { mode?: "lite" | "basic"; vocals?: boolean } }, signal?: AbortSignal) =>
		post<Preflight>("preflight", body, signal),
	script: (
		body: { action: { kind: "write"; idea: string } | { kind: "improve" } | { kind: "fit" }; current: string; seconds: number; context: string },
		signal?: AbortSignal,
	) => post<{ text: string }>("ai/script", body, signal),
	startFragment: (body: { url: string; start: number; end: number; title?: string; full?: boolean }) => post<JobState>("jobs/fragment", body),
	quoteGenerateVoice: (body: Record<string, unknown>, signal?: AbortSignal) =>
		post<{ usd: number; estimated: boolean; account?: string; cached?: boolean; forecast?: number | null }>("quote/generate-voice", body, signal),
	startVoiceover: (body: { source?: Segment; voiceId?: string; voiceName?: string; text: string; language?: string; model?: string; maxUsd?: number; expectedAccount?: string; expectedConnection?: GenerationConnection }) =>
		post<JobState>("jobs/voiceover", body),
	/** `fresh`: a new take even when this lipsync was made before (else the earlier result comes back free). */
	startLipsync: (body: { video: Segment; audioFileId: string; model: string; fit?: "loop" | "speed" | "pad" | "pingpong" | "freeze" | "cut"; fresh?: boolean; takeId?: string; maxUsd?: number; expectedAccount?: string; expectedConnection?: GenerationConnection; recoverOnly?: boolean; kie?: { mode?: "lite" | "basic"; vocals?: boolean }; mode?: "sample"; sampleModel?: string; seed?: number; guidance?: number }) =>
		post<JobState>("jobs/lipsync", body),
	/**
	 * «＋ Add voice»: 10–30 s of someone's speech (an uploaded file, or `length` seconds of it from `start`) becomes one of
	 * «My voices» for ONE platform. `confirmUsd`: the clone's price as the dialog showed it — a paid clone is refused without it.
	 */
	/** `consent`: the dialog's tick — the server refuses a clone without it, so the type asks for it too. */
	startVoiceClone: (body: { fileId: string; start?: number; length?: number; name?: string; platform: string; confirmUsd?: number; consent: true }) => post<JobState>("jobs/voice-clone", body),
	installLocalLipsync: () => post<JobState>("local-lipsync/install", {}),
	/** The voice box got focus: the Mac may load its voice model now, before the job (the server decides). */
	prewarmVoice: (use: "voiceover" | "ready") => post<{ started: boolean }>("prewarm/voice", { use }).catch(() => ({ started: false })),
	job: (id: string, signal?: AbortSignal) => request<JobState>(`jobs/${id}`, { signal }),
	cancel: (id: string) => request<{ cancelled: boolean }>(`jobs/${id}`, { method: "DELETE" }),
	fileUrl: (id: string) => `${BASE}/file/${id}`,

	async fetchFile(id: string, name: string, type: string): Promise<File> {
		const res = await fetch(`${BASE}/file/${id}`);
		if (!res.ok) {
			const data = await res.json().catch(() => null);
			throw new Error(data?.error || "Couldn't get the result file");
		}
		return new File([await res.blob()], name, { type });
	},
};

/** Polls a job until it ends; `onUpdate` gets every state. Stop may abort local waiting, not prove server cancellation. */
export async function followJob(id: string, onUpdate: (s: JobState) => void, signal?: AbortSignal): Promise<JobState> {
	let misses = 0;
	for (;;) {
		signal?.throwIfAborted();
		await new Promise<void>((resolve, reject) => {
			const stop = () => { clearTimeout(timer); signal?.removeEventListener("abort", stop); reject(signal?.reason ?? new DOMException("cancelled", "AbortError")); };
			const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, 700);
			signal?.addEventListener("abort", stop, { once: true });
		});
		signal?.throwIfAborted();
		let s: JobState;
		try {
			s = signal ? await studioApi.job(id, signal) : await studioApi.job(id);
			signal?.throwIfAborted(); // a buffered response can still arrive after Stop
			misses = 0;
		} catch (error) {
			signal?.throwIfAborted();
			if (++misses >= 5) throw error;
			continue;
		}
		onUpdate(s);
		if (s.status !== "running") return s;
	}
}

// Reuse the same immutable File across voice, preflight and lipsync. An asset/key can
// survive Relink, proxy replacement or a project switch while its File changes.
// Never send an earlier fileId for the replacement, nor keep disposed Files alive.
const uploaded = new WeakMap<File, Promise<Uploaded>>();

export function uploadOnce(_key: string, file: File, onProgress?: (p: number) => void) {
	let p = uploaded.get(file);
	if (!p) {
		p = uploadFile(file, onProgress);
		uploaded.set(file, p);
		p.catch(() => { if (uploaded.get(file) === p) uploaded.delete(file); });
	}
	return p;
}

type Uploaded = { fileId: string; duration: number; hasAudio: boolean; hasVideo: boolean };

/** The file's place on this Mac when it is one (an original used where it is: the Mac app's webUtils), else "". */
export function pathOnDisk(file: File): string {
	try {
		const app = (globalThis as { studioApp?: { pathForFile?: (f: File) => string } }).studioApp;
		const found = app?.pathForFile?.(file);
		return typeof found === "string" ? found : "";
	} catch {
		return "";
	}
}

/**
 * perf, 13.11: a clip whose file is on this Mac is handed to the server by its place — the server takes it from there
 * (an APFS clone: no byte copied). Every AI step on a 1 GB talk read the whole file into the page and streamed it to the
 * server only to have it written to disk again. The server takes it under rel3's rule for an original (the very file:
 * same size and date). Anything else (a file made in the page, a changed file, an older server) sends its bytes.
 */
async function uploadFile(file: File, onProgress?: (p: number) => void): Promise<Uploaded> {
	const place = pathOnDisk(file);
	if (place) {
		try {
			const res = await fetch(`${BASE}/upload-path`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "X-Studio": "1" },
				body: JSON.stringify({ path: place, name: file.name, size: file.size, lastModified: file.lastModified }),
			});
			const data = await res.json().catch(() => null);
			if (res.ok && data?.fileId) {
				onProgress?.(1);
				return data as Uploaded;
			}
		} catch {}
	}
	return uploadBytes(file, onProgress);
}

function uploadBytes(file: File, onProgress?: (p: number) => void) {
	return new Promise<{ fileId: string; duration: number; hasAudio: boolean; hasVideo: boolean }>((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("POST", `${BASE}/upload?name=${encodeURIComponent(file.name)}`);
		xhr.setRequestHeader("X-Studio", "1");
		xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
		xhr.onload = () => {
			let data: any = null;
			try {
				data = JSON.parse(xhr.responseText);
			} catch {}
			if (xhr.status >= 200 && xhr.status < 300 && data?.fileId) resolve(data);
			else reject(new Error(data?.error || "Couldn't send the clip for processing"));
		};
		xhr.onerror = () => reject(new Error("Gaziyav's local server is not responding. Restart Gaziyav."));
		xhr.send(file);
	});
}
