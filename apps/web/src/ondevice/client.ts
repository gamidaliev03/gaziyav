// On-device AI in the window: status of the downloadable models, install / cancel / remove. Any feature that needs a
// model calls `await requireModel(id, { onProgress, signal })`: when it is already here this returns at once;
// otherwise its download starts right away — no question — inside the feature's own progress, and the feature's
// Cancel stops it. The one question left: not enough free disk space for it.
import { create } from "zustand";
import { openSettings } from "@/settings/settings-store";
import { generateUUID } from "@/utils/id";
import type { JobState } from "@/studio/server/jobs";

export type ModelId = "whisper" | "lipsync" | "voice" | "cleanup" | "denoise" | "separate" | "voicechange" | "retouch" | "hear";

export interface ModelStatus {
	id: ModelId;
	title: string;
	purpose: string;
	downloadBytes: number;
	diskBytes: number;
	/** Room the install needs on the disk now (download + runtime + the unpacking), as the server will count it. */
	installBytes: number;
	installed: boolean;
	verified: boolean;
	needsRepair?: boolean;
	unsupported?: string;
	note?: string;
	/** Carried by the app (the «with models» build): installs without the internet. */
	bundled?: boolean;
	/** Runs on another feature's download (no feature does today). */
	sharedWith?: string;
	job?: JobState;
	/** Its job is the quiet background download (Settings shows one quiet line for it). */
	background?: boolean;
	/** small: ≤ 1 GB, comes by itself in the background; large: downloads on first use (or in the background when Settings says so). */
	size?: "small" | "large";
	/** The memory the model wants (bytes), shown beside its size in Settings; 16 GB marks the heavy ones a smaller Mac is not offered. */
	minMemory?: number;
}

/** The quiet background download (ondevice/background.ts). */
export interface BackgroundStatus {
	state: "off" | "waiting-project" | "scheduled" | "downloading" | "paused" | "done";
	model?: ModelId;
	title?: string;
	progress?: number;
	reason?: string;
	large: boolean;
	left: ModelId[];
	/** What «Download large models in the background» would bring (bytes). */
	largeBytes?: number;
}

export interface OndeviceState {
	models: ModelStatus[];
	library: { folder: string };
	/** The volume the models go to: free and total bytes. */
	disk?: { free: number; total: number };
	background?: BackgroundStatus;
}

const BASE = "/api/ondevice";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`${BASE}/${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), "X-Studio": "1" } });
	} catch {
		throw new Error("The app's local server is not responding. Restart the app.");
	}
	const data = await res.json().catch(() => null);
	if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
	return data as T;
}

export const ondeviceApi = {
	status: () => request<OndeviceState>("status"),
	install: (id: ModelId) => request<JobState>(`install/${id}`, { method: "POST" }),
	repair: (id: ModelId) => request<JobState>(`repair/${id}`, { method: "POST" }),
	cancel: (id: ModelId) => request<{ cancelled: boolean }>(`cancel/${id}`, { method: "POST", signal: AbortSignal.timeout(10_000) }),
	remove: (id: ModelId) => request<{ removed: boolean }>(`remove/${id}`, { method: "POST" }),
	background: (body: { project?: true; busy?: string[]; large?: boolean }) =>
		request<BackgroundStatus>("background", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	setLibrary: (folder: string) =>
		request<{ folder: string }>("library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder }) }),
};

interface Store {
	state: OndeviceState | null;
	error: string | null;
	/** The one question a feature can ask: which model has no room on the disk. */
	prompt: ModelId | null;
	refresh: () => Promise<OndeviceState | null>;
}

let requestedStatus = 0;
let appliedStatus = 0;
export const useOndeviceStore = create<Store>((set, get) => ({
	state: null,
	error: null,
	prompt: null,
	refresh: async () => {
		const revision = ++requestedStatus;
		const latest = () => get().error ? null : get().state;
		try {
			const state = await ondeviceApi.status();
			if (revision < appliedStatus) return latest();
			appliedStatus = revision;
			set({ state, error: null });
			return state;
		} catch (error) {
			if (revision < appliedStatus) return latest();
			appliedStatus = revision;
			set({ error: (error as Error).message });
			return null;
		}
	},
}));

/** Opens Settings → Services → AI on this Mac (the one place the models are managed; Settings is mounted for the whole app). */
export function openOndevice() {
	openSettings("ondevice");
}

const waiters = new Map<ModelId, Array<{ resolve: () => void; reject: (e: Error) => void }>>();

/** Called by the prompt when the model is installed or the user gave up. */
export function settlePrompt(id: ModelId, ok: boolean, why?: string) {
	const list = waiters.get(id) ?? [];
	waiters.delete(id);
	for (const w of list) {
		if (ok) w.resolve();
		else w.reject(Object.assign(new Error(why || "Cancelled"), { name: why ? "Error" : "AbortError" }));
	}
	if (useOndeviceStore.getState().prompt === id) useOndeviceStore.setState({ prompt: null });
}

/** How a feature waits for its model: the download's progress in its own progress line; its Cancel stops it. */
export interface ModelWait {
	onProgress?: (fraction: number, label: string) => void;
	signal?: AbortSignal;
}

/** A download job's overall progress (its stages: files, then the Python packages). */
export function jobProgress(job: JobState | undefined): number {
	if (!job) return 0;
	const stage = job.stages.find((st) => st.status === "running");
	const done = job.stages.filter((st) => st.status === "done" || st.status === "skipped").length;
	return Math.min(1, (done + (stage?.progress ?? 0)) / Math.max(1, job.stages.length));
}

/** A job's error as one calm sentence: the stage's name the server puts first («Downloading the model (0.6 GB): …») goes. */
export function calmError(text: string | undefined): string {
	const s = (text ?? "").trim();
	const tail = /^[^:]{3,80}: (.+)$/.exec(s)?.[1];
	return tail && /[.!?]$/.test(tail) ? tail : s || "The download failed";
}

/** What the asker and the activity list show while the model comes: bytes when the files are all it does. */
function waitLabel(model: ModelStatus, job: JobState | undefined, f: number): string {
	const files = job?.stages.length === 1 ? job.stages[0] : undefined;
	if (files && model.downloadBytes > 0) return `Downloading the model · ${f * model.downloadBytes < 1e6 ? "0 MB" : formatBytes(f * model.downloadBytes)} / ${formatBytes(model.downloadBytes)}`;
	return `Downloading the model · ${formatBytes(model.downloadBytes)} · ${Math.round(f * 100)} %`;
}

/** The model's job in the one job list (and on disk: a kill brings it back failed with ↻; jobs/point-source.ts resumes it). */
export const modelJobId = (id: ModelId) => `model-${id}`;

/**
 * Resolves when the model is on this Mac. When it isn't, its download starts at once — no question — and shows in the
 * feature's own progress («Downloading the model · 120 MB / 574 MB») and as a Job in the activity list (Cancel there,
 * ↻ after a failure, durable). Started in Settings or by a feature, it is the same download: each shows it. A dead host
 * is said within seconds (download.ts CONTACT_MS) in one sentence. The one question: not enough free disk space.
 */
interface ModelFlight {
	controller: AbortController;
	consumers: Set<ModelWait>;
	done: Promise<void>;
}
const modelFlights = new Map<ModelId, ModelFlight>();

/** Settings cancels the whole model download, unlike one feature detaching
 * from a shared flight. A download started elsewhere still uses the server. */
export async function cancelModel(id: ModelId): Promise<void> {
	const flight = modelFlights.get(id);
	if (!flight) { await ondeviceApi.cancel(id); return; }
	flight.controller.abort();
	await flight.done.catch(() => {});
}

export async function requireModel(id: ModelId, wait: ModelWait = {}): Promise<void> {
	wait.signal?.throwIfAborted();
	let flight = modelFlights.get(id);
	if (flight?.controller.signal.aborted) {
		// The last waiter stopped the previous installer. Let it finish releasing its job
		// before a new request (for example Retry) takes the same server slot.
		await flight.done.catch(() => {});
		return requireModel(id, wait);
	}
	if (!flight) {
		const controller = new AbortController();
		const consumers = new Set<ModelWait>();
		const created: ModelFlight = { controller, consumers, done: Promise.resolve() };
		created.done = Promise.resolve().then(() => installAndWait(id, {
			signal: controller.signal,
			onProgress: (fraction, label) => { for (const w of consumers) w.onProgress?.(fraction, label); },
		}, () => controller.abort())).finally(() => {
			if (modelFlights.get(id) === created) modelFlights.delete(id);
		});
		modelFlights.set(id, created);
		flight = created;
	}
	const shared = flight;
	// Each invocation owns its interest in the model, even when callers share a signal or options.
	const consumer = { ...wait };
	shared.consumers.add(consumer);
	return new Promise<void>((resolve, reject) => {
		const detach = () => {
			wait.signal?.removeEventListener("abort", onAbort);
			shared.controller.signal.removeEventListener("abort", onSharedAbort);
			shared.consumers.delete(consumer);
		};
		const onAbort = () => {
			detach();
			if (!shared.consumers.size) shared.controller.abort();
			reject(new DOMException("Cancelled", "AbortError"));
		};
		// Global model Cancel (Activity/Settings) stops every waiting feature
		// immediately, while the shared flight keeps its server slot until settled.
		const onSharedAbort = () => {
			detach();
			reject(new DOMException("Cancelled", "AbortError"));
		};
		wait.signal?.addEventListener("abort", onAbort, { once: true });
		shared.controller.signal.addEventListener("abort", onSharedAbort, { once: true });
		if (shared.controller.signal.aborted) onSharedAbort();
		shared.done.then(() => { detach(); resolve(); }, (error) => { detach(); reject(error); });
	});
}

async function installAndWait(id: ModelId, wait: ModelWait, stop: () => void): Promise<void> {
	wait.signal?.throwIfAborted();
	const state = await useOndeviceStore.getState().refresh();
	wait.signal?.throwIfAborted();
	if (!state) throw new Error(useOndeviceStore.getState().error || "Could not check the local model status.");
	const model = state.models.find((m) => m.id === id);
	if (model?.installed) return;
	if (model?.unsupported) throw new Error(model.unsupported);
	if (!model) throw new Error("This feature isn't in this build of the app.");
	const running = model.job?.status === "running";
	// The same figure the server refuses on, plus a little for what the feature itself writes meanwhile.
	if (!running && state?.disk && state.disk.free > 0 && state.disk.free < model.installBytes + 256e6) {
		useOndeviceStore.setState({ prompt: id });
		throw new Error(`Not enough free space for ${model.title}: it needs ${formatBytes(model.installBytes)} to download and set up, the disk has ${formatBytes(state.disk.free)} free.`);
	}
	const { jobCenter } = await import("@/jobs/store");
	wait.signal?.throwIfAborted();
	const jobId = modelJobId(id);
	const runId = generateUUID();
	const retry = () => void requireModel(id).catch(() => {});
	jobCenter.start({
		id: jobId,
		runId,
		kind: "other",
		title: model.title,
		stage: waitLabel(model, undefined, 0),
		progress: 0,
		// Bind the row to this specific flight. The install may not yet have
		// been accepted; onAbort below cancels exactly once after acceptance.
		cancel: stop,
		resume: { type: "ondevice-model", model: id },
	});
	// Asked even when it is already downloading: a download the background queue started then goes at full speed and
	// stops giving way (the feature is waiting for it now); the server never starts a second one.
	try {
		await ondeviceApi.install(id);
	} catch (error) {
		const why = calmError((error as Error).message);
		jobCenter.fail(jobId, why);
		jobCenter.update(jobId, { retry });
		throw new Error(why);
	}
	let shown = 0;
	return new Promise<void>((resolve, reject) => {
		let timer: ReturnType<typeof setInterval> | null = null;
		const end = (outcome: "done" | "failed" | "cancelled", why?: string) => {
			if (timer) clearInterval(timer);
			timer = null;
			wait.signal?.removeEventListener("abort", onAbort);
			const calm = calmError(why);
			if (outcome === "done") jobCenter.finish(jobId);
			else if (outcome === "failed") {
				jobCenter.fail(jobId, calm);
				jobCenter.update(jobId, { retry });
			} else jobCenter.cancelled(jobId);
			if (outcome === "done") {
				// One quiet moment, then the row leaves (the feature carries on with its own job).
				setTimeout(() => {
					// The same model slot can already belong to a fresh install
					// (or a newer completion). Never remove that replacement.
					const own = jobCenter.findByRunId(runId);
					if (own?.id === jobId && own.status === "done") jobCenter.remove(jobId);
				}, 1500);
				resolve();
			} else reject(outcome === "cancelled" ? new DOMException("Cancelled", "AbortError") : new Error(calm));
		};
		const onAbort = () => {
			if (timer) clearInterval(timer);
			timer = null;
			// Waiters detach immediately; keep the shared slot until the server has received
			// the old cancellation, so a late POST cannot cancel a freshly started Retry.
			void ondeviceApi.cancel(id).catch(() => {}).finally(() => end("cancelled"));
		};
		if (wait.signal?.aborted) return onAbort();
		wait.signal?.addEventListener("abort", onAbort, { once: true });
		let checking = false;
		let missingInstallSnapshots = 0;
		const tick = async () => {
			if (checking) return;
			checking = true;
			const current = await useOndeviceStore.getState().refresh().finally(() => { checking = false; });
			if (!timer || !current) return;
			const m = current.models.find((x) => x.id === id);
			if (!m) return void end("failed", "This feature isn't in this build of the app.");
			if (m.installed) return void end("done");
			if (m.unsupported) return void end("failed", m.unsupported);
			const status = m.job?.status;
			if (status === "failed") return void end("failed", m.job?.error);
			if (status === "cancelled") return void end("cancelled");
			// The server publishes the accepted job before returning install().
			// Allow brief stale snapshots but don't wait forever after a restart
			// lost the job, or reported completion without installed files.
			// A failed status request above is not proof that the job is gone.
			if (!status || status === "done") {
				if (++missingInstallSnapshots >= 3) return void end("failed", "The model download was interrupted. Retry to resume it.");
			} else missingInstallSnapshots = 0;
			// The bar never goes back (a resumed file starts its reading again from what is on disk).
			shown = Math.max(shown, jobProgress(m.job));
			const label = waitLabel(m, m.job, shown);
			wait.onProgress?.(shown, label);
			jobCenter.update(jobId, { stage: label, progress: shown });
		};
		timer = setInterval(() => void tick(), 600);
		void tick();
	});
}

export const formatBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
