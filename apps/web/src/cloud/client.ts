// AI image / AI video in the editor (client side; Modal behind it): whether the deployment is connected, the generations of this
// Mac (kept between launches) and the way a finished one gets into the project — only when taken: + adds it to Media,
// a drag or a double-click puts it on the timeline.
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { EditorCore } from "@/core";
import { downloadMediaFile, MediaDownloadError } from "@/media/download-file";
import { processMediaAssets } from "@/media/processing";
import { type Job, jobCenter, useJobsStore } from "@/jobs/store";
import type { MediaAsset } from "@/media/types";
import { t } from "@/i18n";
import { uploadOnce } from "@/studio/client/api";
import { placeOnTimeline } from "@/studio/client/editor-bridge";
import { storageService } from "@/services/storage/service";
import { generateUUID } from "@/utils/id";

/** A file bigger than this goes up by the streaming upload, not as the body of the request. */
const BODY_LIMIT = 64e6;
import { TICKS_PER_SECOND } from "@/wasm";
import { approveSpend } from "./spend";
import { startCardVariant } from "./card-variant";
import type { ModalGenerationApproval, Started } from "./server";
import { falModel, usd } from "@/fal/models";
import { type VideoMode, videoModelTitle } from "@/fal/video";
import type { WsField } from "@/wavespeed/schema";
import { setOwnOnOffer } from "@/owngpu/catalog";
import { DEFAULT_GENERATION_BACKEND, type GenerationBackend } from "@/ai/generation-backend";

export type Kind = "video" | "image" | "audio";

export interface PointStatus {
	connected: boolean;
	configured?: boolean;
	problem?: "missing" | "deploy" | "offline" | "auth";
	backend?: GenerationBackend;
	account?: string | null;
	name?: string;
	/** What each API with a key has left, in US dollars (null: no key, or it didn't say). */
	balances?: { wavespeed: number | null; kie: number | null; own?: number | null };
	/** The own card (docs/OWN-GPU.md): whether the Vast key is in, and the machine's state. */
	own?: { key: boolean; state?: string };
	balance?: number | null;
	unit?: string;
	error?: string | null;
	signingIn?: boolean;
}

export interface PointModel {
	id: string;
	title: string;
	kind: Kind;
	maker?: string;
	/** The model a feature starts on: the list is cheapest first. */
	default?: boolean;
	/** The API the model runs on (a job goes there). */
	api?: "wavespeed" | "kie" | "fal" | "own" | "modal";
	/** The own card's row: measured or not, a licence that needs the user's tick, the wait with the price. */
	own?: OwnRowMark;
	/** The list price (US dollars): a second of video at the model's start settings, or a picture. */
	usd?: number;
	needsImage?: boolean;
	/** Video: the tab it is listed under. */
	mode?: VideoMode;
	/** WaveSpeed: the model's own inputs (its form is built from them), how it is billed, its marks. */
	fields?: WsField[];
	unit?: "second" | "run";
	spicy?: boolean;
	note?: string;
	limits?: {
		max_prompt_characters?: number | null;
		max_simple_prompt_characters?: number | null;
		max_reference_images?: number | null;
		supported_aspect_ratios?: string[];
		supported_durations_seconds?: number[];
		supported_qualities?: string[];
	};
}

/** What an own card's row carries beside its price (cloud/server.ts OwnMark). */
export interface OwnRowMark {
	measured: boolean;
	licence?: { id: string; name: string; url: string; limits?: string };
	quick?: boolean;
	cold: boolean;
	firstSeconds: number;
	eachSeconds: number;
}

/** The own card's price in parts (cloud/server.ts OwnEstimate). */
export interface OwnQuote {
	run: number;
	start: number;
	tail: number;
	cold: boolean;
	firstSeconds: number;
	eachSeconds: number;
	usdHour: number;
}

export interface PointJob {
	backend?: GenerationBackend;
	id: string;
	kind: Kind;
	model: string;
	prompt: string;
	cost: number;
	/** The provider's reported charge, when known. Active estimates remain in cost. */
	chargedUsd?: number;
	chargePending?: boolean;
	state: "queued" | "running" | "succeeded" | "failed";
	progress: number;
	error: string | null;
	canResume?: boolean;
	terminal?: boolean;
	files: { path: string; name: string; kind: Kind }[];
	at: number;
	/** Seconds asked for (video / audio). */
	duration?: number;
	/** Started by Gaziyav AI (it places the result itself). */
	quiet?: boolean;
	/** The timeline still this clip was made from (AI video → Image → the selected clip): «↓» puts the clip in its place. */
	replaces?: { trackId: string; elementId: string };
	/** What was asked (Retry runs it again). */
	input?: PointInput;
	/** The project it was made in: each project's panel lists only its own generations (the owner, 16.11). */
	projectId?: string;
	sceneId?: string;
	take?: string;
	/** The model's name as the server has it (a WaveSpeed id is not in the page's own tables). */
	title?: string;
	/** One line when it was made another way than asked (on kie.ai instead of an empty WaveSpeed). */
	note?: string | null;
	/** While it is not running yet on the own card: «Renting a card», «Models · 2.1 of 38 GB». */
	stage?: string;
	/** The own card's start ring (one percent that only grows) while its card is rented and its models load. */
	startPct?: number;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(`/api/cloud/${path}`, { ...init, headers: { "Content-Type": "application/json", "X-Studio": "1", ...(init?.headers ?? {}) } });
	const data = (await res.json().catch(() => ({}))) as T & { error?: string; refused?: boolean };
	// (a price refused is answered with 200 and `refused`: the same error for the caller, no failed request on the page)
	if (!res.ok || data?.refused) throw new Error(data?.error || "The generator didn't answer. Check the internet connection.");
	return data;
}

type StoppedDispatch = { receipt?: Started; prevented: boolean };

/** A Stop has a separate route, so it can overtake a request or its acknowledgement. */
async function submitWithStop<T>(
	signal: AbortSignal,
	submit: (dispatchId: string, requestSignal: AbortSignal) => Promise<T>,
	onStopped: (ack: StoppedDispatch) => void,
): Promise<T> {
	signal.throwIfAborted();
	const dispatchId = generateUUID();
	let stop!: () => void;
	const interrupted = new Promise<never>((_, reject) => {
		stop = () => {
			void api<StoppedDispatch>(`stop-dispatch/${dispatchId}`, {
				method: "POST", keepalive: true, signal: AbortSignal.timeout(1_500),
			}).then(onStopped).catch(() => {}).finally(() => reject(signal.reason));
		};
	});
	signal.addEventListener("abort", stop, { once: true });
	try {
		const response = submit(dispatchId, AbortSignal.any([signal, AbortSignal.timeout(120_000)])).then(
			(value) => signal.aborted ? interrupted : value,
			(error) => {
				if (signal.aborted) return interrupted;
				throw error;
			},
		);
		return await Promise.race([response, interrupted]);
	} finally {
		signal.removeEventListener("abort", stop);
	}
}

/**
 * One generation. References are ids from pointReference(): a video starts from the first picture (image → video),
 * image models follow the pictures.
 */
export interface PointInput {
	kind: Kind;
	backend?: GenerationBackend;
	prompt: string;
	model: string;
	aspect_ratio?: string;
	duration_seconds?: number;
	quality?: string;
	image_asset_ids?: string[];
	video_asset_ids?: string[];
	audio_asset_ids?: string[];
	/** For a price only: how many pictures will be sent (they are uploaded when Generate is pressed). */
	reference_count?: number;
	/** Whole seconds of the reference clip (video_asset_ids). */
	reference_video_duration_seconds?: number;
	/** Video: the mode (text, image, frames, reference, motion, edit, avatar; extend on kie.ai) and its settings. */
	mode?: VideoMode;
	end_image_asset_ids?: string[];
	reference_asset_ids?: string[];
	generate_audio?: boolean;
	seed?: number;
	negative_prompt?: string;
	character_orientation?: "image" | "video";
	keep_sound?: boolean;
	/** Whole seconds of the sound (audio_asset_ids), for the price before it is uploaded. */
	reference_audio_duration_seconds?: number;
	/** A WaveSpeed model's own settings and files, by its schema's names (files: ids from pointUpload). */
	fields?: Record<string, unknown>;
	media?: Record<string, string[]>;
	/** For a price before anything is uploaded: how many files each of those inputs will get. */
	media_counts?: Record<string, number>;
	/** Price a planned request locally, before its references can be uploaded. */
	live?: boolean;
	/** Audio: a voice of the model, the text's language, a music style, a song with words. */
	voice?: string;
	language_code?: string;
	style?: string;
	with_lyrics?: boolean;
	/** The result's name in Media, in the interface's language (Claude's chat: the prompt may be English). Not sent. */
	name?: string;
}

/** What the home page hands the Generate tab: the mode and the typed request. */
export interface PointDraft {
	kind: Kind;
	prompt?: string;
}

/** The AI video tab's last mode and model of each mode (kept between launches). */
export interface VideoPrefs {
	mode?: VideoMode;
	/** By mode, with WaveSpeed picks under `wavespeed:<mode>`. */
	models?: Record<string, string>;
}

interface PointStartOptions {
	quiet?: boolean;
	confirmModal?: boolean;
	/** The account that supplied the approved quote. */
	approvalAccount?: string;
	checkModalApproval?: (approval: ModalGenerationApproval) => Promise<void>;
	signal?: AbortSignal;
	onStoppedBeforeReceipt?: (jobId: string | undefined, prevented: boolean) => void;
	allowed?: number;
	replaces?: { trackId: string; elementId: string };
	once?: boolean;
	again?: boolean;
	retry?: boolean;
	/** Browser edition locates the exact accepted receipt by the original job ID. */
	retryJobId?: string;
	resumeOnly?: boolean;
	retryStopped?: boolean;
	variantAccount?: string;
	projectId?: string;
	sceneId?: string;
	take?: string;
}

type SameGeneration = { state: "running" | "succeeded" | "failed"; at?: number };

interface State {
	status: PointStatus | null;
	checkingConnection: boolean;
	jobs: PointJob[];
	draft: PointDraft | null;
	video: VideoPrefs;
	setDraft: (draft: PointDraft | null) => void;
	setVideo: (prefs: VideoPrefs) => void;
	refresh: (waitForCheck?: boolean | "unless-modal") => Promise<PointStatus>;
	start: (input: PointInput, options?: PointStartOptions) => Promise<PointJob & { same?: SameGeneration }>;
	poll: (id?: string) => Promise<void>;
	refreshCharge: (id: string) => Promise<void>;
	forget: (id: string) => void;
	/** Requests a stop. Polling reports the outcome from the server. */
	cancel: (id: string) => Promise<void>;
	/** Runs a failed or stopped generation again with the same settings (a new job in its place). */
	retry: (id: string, resumeOnly?: boolean, signal?: AbortSignal) => Promise<PointJob>;
}

export const activePointBackend = (): GenerationBackend => usePoint.getState().status?.backend ?? DEFAULT_GENERATION_BACKEND;

const connectionCheckError = "Could not check the connection. Try again.";

async function readPointStatus(path: string, signal: AbortSignal): Promise<PointStatus> {
	const status = await api<PointStatus>(path, { signal });
	if (typeof status.connected !== "boolean") throw new Error(connectionCheckError);
	return status;
}

let statusRead: Promise<{ visible: PointStatus; checked?: Promise<PointStatus> }> | undefined;
let connectionProbe: { backend: GenerationBackend; account?: string | null; abort: AbortController; result: Promise<PointStatus> } | undefined;
const pollingJobs = new Map<string, { job: PointJob; abort: AbortController; read: Promise<void> }>();
const checkingCharges = new WeakMap<PointJob, Promise<void>>();

export async function readPointJob(id: string, signal?: AbortSignal): Promise<Omit<PointJob, "prompt" | "at">> {
	const status = await api<Omit<PointJob, "prompt" | "at">>(`job/${encodeURIComponent(id)}`, { signal });
	if (!status || (status.id !== undefined && status.id !== id) ||
		(status.state !== "queued" && status.state !== "running" && status.state !== "succeeded" && status.state !== "failed") ||
		!Array.isArray(status.files) || status.files.some((file) => !file || typeof file.name !== "string" || typeof file.path !== "string")) {
		throw new Error("Could not read the generation status. The same job will be checked again.");
	}
	return status;
}

export const usePoint = create<State>()(
	persist(
		(set, get) => ({
			status: null,
			checkingConnection: false,
			jobs: [],
			draft: null,
			video: {},
			setDraft: (draft) => set({ draft }),
			setVideo: (prefs) => set({ video: { ...get().video, ...prefs, models: { ...get().video.models, ...prefs.models } } }),
			refresh: async (waitForCheck = false) => {
				if (!statusRead) {
					statusRead = readPointStatus("status?check=0", AbortSignal.timeout(5_000)).catch(() => null).then((local) => {
						const previous = get().status;
						if (!local) {
							if (previous && connectionProbe) return { visible: previous, checked: connectionProbe.result };
							const visible: PointStatus = { ...previous, connected: false, problem: "offline", error: connectionCheckError };
							set({ status: visible, checkingConnection: false });
							return { visible };
						}
						if (local.own) setOwnOnOffer(local.own.key === true);
						if (local.problem || local.configured !== true || !local.backend) {
							connectionProbe?.abort.abort();
							connectionProbe = undefined;
							set({ status: local, checkingConnection: false });
							return { visible: local };
						}
						// Keep the last balance and connection result while rechecking the same configured account.
						const visible = previous?.backend === local.backend && previous?.account === local.account && previous?.configured === true ? previous : local;
						if (connectionProbe?.backend === local.backend && connectionProbe.account === local.account) {
							return { visible, checked: connectionProbe.result };
						}
						connectionProbe?.abort.abort();
						const abort = new AbortController();
						const checked = readPointStatus(`status?service=${local.backend}`, AbortSignal.any([abort.signal, AbortSignal.timeout(60_000)]))
							.catch((): PointStatus => ({ ...local, connected: false, problem: "offline", error: connectionCheckError }))
							.then((result) => {
								if (connectionProbe?.result !== checked) return get().status ?? result;
								connectionProbe = undefined;
								set({ status: result, checkingConnection: false });
								return result;
							});
						connectionProbe = { backend: local.backend, account: local.account, abort, result: checked };
						set({ status: visible, checkingConnection: true });
						return { visible, checked };
					}).finally(() => { statusRead = undefined; });
					if (!get().checkingConnection) set({ checkingConnection: true });
				}
				const { visible, checked } = await statusRead;
				return checked && (waitForCheck === true || (waitForCheck === "unless-modal" && visible.backend !== "modal")) ? checked : visible;
			},
			start: async (input, options) => {
				const editor = EditorCore.getInstance();
				const projectId = options?.projectId ?? editor.project.getActiveOrNull()?.metadata.id;
				const sceneId = options?.sceneId ?? editor.scenes.getActiveSceneOrNull()?.id;
				const backend = input.backend ?? activePointBackend();
				const confirmModal = options?.confirmModal ?? (options?.quiet === true && backend === "modal");
				let allowed = options?.allowed;
				let approvalAccount = options?.approvalAccount;
				if (options?.quiet && !confirmModal && allowed === undefined) {
					const { cost: price, account } = await quotePoint({ ...input, backend }, backend === "wavespeed");
					if (backend === "wavespeed" && !account) throw new Error("The generation price is unavailable.");
					options.signal?.throwIfAborted();
					const ok = await approveSpend(describeInput(input), price, input.prompt, false, account ? { scope: { backend, account } } : undefined);
					if (!ok) throw new Error(`The user didn't allow spending ${usd(price)} on this. Don't try again; ask what to do instead.`);
					if (projectId !== editor.project.getActiveOrNull()?.metadata.id || sceneId !== editor.scenes.getActiveSceneOrNull()?.id) {
						throw new DOMException("Generation was not started.", "AbortError");
					}
					allowed = ok.usd ?? price;
					approvalAccount = account;
				}
				const { name: _name, ...sent } = input;
				const body = { ...sent, backend, once: options?.once ?? true, again: options?.again === true, retry: options?.retry === true, retryJobId: options?.retryJobId, resumeOnly: options?.resumeOnly === true, retryStopped: options?.retryStopped === true, take: options?.take, variantAccount: options?.variantAccount, confirmModal, scope: projectId };
				const rememberNew = ({ jobId, cost, note, take, backend: acceptedBackend }: Started) => {
					const pinned = acceptedBackend ?? backend;
					const job: PointJob = { id: jobId, backend: pinned, kind: input.kind, model: input.model, prompt: input.prompt, cost, state: "queued", progress: 0, error: null, files: [], at: Date.now(), input: { ...input, backend: pinned }, projectId, sceneId, take, ...(note ? { note } : {}), ...(input.duration_seconds ? { duration: input.duration_seconds } : {}), ...(options?.quiet ? { quiet: true } : {}), ...(options?.replaces ? { replaces: options.replaces } : {}) };
					const jobs = get().jobs;
					const completed = jobs.filter((item) => !isActive(item)).slice(0, 39);
					set({ jobs: [job, ...jobs.filter((item) => isActive(item) || completed.includes(item))] });
					return job;
				};
				const submit = () => {
					const send = (dispatchId?: string, signal?: AbortSignal) => api<Started | { approval: ModalGenerationApproval }>("generate", {
						method: "POST", signal, body: JSON.stringify({ ...body, allowed, approvalAccount, dispatchId }),
					});
					if (!options?.signal) return send();
					return submitWithStop(options.signal, send, ({ receipt, prevented }) => {
						if (receipt && !get().jobs.some((job) => job.id === receipt.jobId)) rememberNew(receipt);
						options.onStoppedBeforeReceipt?.(receipt?.jobId, prevented);
					});
				};
				let result = await submit();
				while (result && "approval" in result) {
					const { account, forecast, maxUsd } = result.approval;
					if (!confirmModal || backend !== "modal" || !/^[a-f0-9]{64}$/.test(account) || !Number.isFinite(forecast) || forecast < 0 || !Number.isFinite(maxUsd) || maxUsd <= 0) {
						throw new Error("The generation price is unavailable.");
					}
					options?.signal?.throwIfAborted();
					await options?.checkModalApproval?.(result.approval);
					options?.signal?.throwIfAborted();
					const consent = (await approveSpend(describeInput(input), maxUsd, input.prompt, options?.quiet ? false : "modal", { forecast, scope: { backend, account } }))?.usd;
					if (consent == null || projectId !== editor.project.getActiveOrNull()?.metadata.id || sceneId !== editor.scenes.getActiveSceneOrNull()?.id) {
						throw new DOMException("Generation was not started.", "AbortError");
					}
					if (!Number.isFinite(consent) || consent <= 0) throw new Error("The approved Modal spending limit is invalid.");
					allowed = Math.min(consent, maxUsd);
					approvalAccount = account;
					result = await submit();
				}
				const { jobId, same } = result ?? {};
				if (!result || typeof jobId !== "string" || !jobId) throw new Error("The generator didn't answer. Check the internet connection.");
				const existing = get().jobs.find((item) => item.id === jobId);
				if (existing) {
					if (existing.state === "succeeded" && same?.state === "succeeded") return { ...existing, same };
					// Submit accepted this ID again. Reconcile its receipt even when an earlier
					// status read marked the local card interrupted during startup.
					const resumed: PointJob = isActive(existing) ? { ...existing } : { ...existing, state: "queued", error: null, progress: 0, files: [], terminal: undefined };
					set({ jobs: get().jobs.map((job) => job.id === jobId ? resumed : job) });
					const poll = get().poll(jobId);
					if (!options?.signal) await poll;
					const current = get().jobs.find((job) => job.id === jobId) ?? resumed;
					return same ? { ...current, same } : current;
				}
				const job = rememberNew(result);
				void get().refresh();
				// an own-card job starts the card: the machine line reads the state now (it polls every 15 s while the card
				// is off, so it said «Card off» through the whole start) — 1.0.74
				if (String(input.model ?? "").startsWith("own/")) void import("@/owngpu/components/own-status").then((m) => m.useOwn.getState().load()).catch(() => {});
				return same ? { ...job, same } : job;
			},
			poll: async (id) => {
				const active = get().jobs.filter((job) => isActive(job) && (!id || job.id === id));
				await Promise.all(active.map((j) => {
					const existing = pollingJobs.get(j.id);
					if (existing?.job === j) return existing.read;
					// A newly accepted receipt can replace an older read without waiting for its response.
					existing?.abort.abort();
					const abort = new AbortController();
					const read = (async () => {
						try {
							const status = await readPointJob(j.id, AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)]));
							const jobs = get().jobs;
							if (!jobs.includes(j)) return;
							const chargedUsd = reportedCharge(status.chargedUsd);
							const next: PointJob = {
								...j,
								backend: j.backend ?? status.backend,
								state: status.state,
								progress: typeof status.progress === "number" && Number.isFinite(status.progress) ? status.progress : j.progress,
								error: typeof status.error === "string" ? status.error : null,
								canResume: status.canResume,
								terminal: status.terminal,
								files: status.files,
								model: status.model || j.model,
								title: status.model || j.title,
								cost: typeof status.cost === "number" && status.cost >= 0 ? status.cost : j.cost,
								chargedUsd,
								chargePending: status.chargePending === true && chargedUsd === undefined,
								note: status.note || j.note,
								stage: status.stage || undefined,
								startPct: typeof status.startPct === "number" ? Math.max(j.startPct ?? 0, status.startPct) : undefined,
							};
							set({ jobs: jobs.map((job) => job === j ? next : job) });
							if (status.state === "succeeded") void get().refresh();
							if (status.state === "succeeded" || status.state === "failed") {
								void import("@/settings/services-store").then((m) => m.useServices.getState().load()).catch(() => {});
								if (String(j.input?.model ?? j.model ?? "").startsWith("own/")) void import("@/owngpu/components/own-status").then((m) => m.useOwn.getState().load()).catch(() => {});
							}
						} catch (e) {
							if (get().jobs.includes(j)) set({ jobs: get().jobs.map((x) => (x === j ? { ...x, error: (e as Error).message } : x)) });
						}
					})().finally(() => {
						if (pollingJobs.get(j.id)?.read === read) pollingJobs.delete(j.id);
					});
					pollingJobs.set(j.id, { job: j, abort, read });
					return read;
				}));
			},
			refreshCharge: async (id) => {
				const job = get().jobs.find((item) => item.id === id);
				if (job?.state !== "failed" || !job.chargePending) return;
				const existing = checkingCharges.get(job);
				if (existing) return existing;
				const refresh = api<Pick<PointJob, "state" | "chargedUsd" | "chargePending">>(`job/${id}`, { signal: AbortSignal.timeout(2_000) })
					.then((status) => {
						if (status.state !== "failed") return;
						const chargedUsd = reportedCharge(status.chargedUsd);
						if (chargedUsd === undefined && status.chargePending === true) return;
						const jobs = get().jobs;
						if (jobs.includes(job)) set({ jobs: jobs.map((item) => item === job ? { ...item, chargedUsd, chargePending: false } : item) });
					})
					.catch(() => {})
					.finally(() => { checkingCharges.delete(job); });
				checkingCharges.set(job, refresh);
				return refresh;
			},
			forget: (id) => set({ jobs: get().jobs.filter((j) => j.id !== id || isActive(j)) }),
			cancel: async (id) => {
				await api(`cancel/${id}`, { method: "POST" });
				// A read that started before Stop can still report the earlier state.
				const pending = pollingJobs.get(id);
				if (pending && get().jobs.includes(pending.job)) {
					set({ jobs: get().jobs.map((job) => job === pending.job ? { ...job } : job) });
				}
				await get().poll(id);
			},
			retry: async (id, resumeOnly = false, signal) => {
				const old = get().jobs.find((j) => j.id === id);
				if (!old?.input) throw new Error("This generation can't be repeated: start it again from the form.");
				const backend = old.backend ?? old.input.backend ?? "modal";
				const job = await get().start({ ...old.input, backend }, { projectId: old.projectId, sceneId: old.sceneId, replaces: old.replaces, take: old.take, once: true, retry: true, retryJobId: id, resumeOnly, signal, ...(backend === "wavespeed" ? { allowed: old.cost } : { confirmModal: true }) });
				// The new run takes the old card's place.
				if (job.id !== id) get().forget(id);
				return job;
			},
		}),
		{ name: "gaziyav-ai-generate", partialize: (s) => ({ jobs: s.jobs, video: s.video }) },
	),
);

const isActive = (job: PointJob) => job.state === "queued" || job.state === "running";

/**
 * A model's name from the catalog by its id or fal endpoint («Seedance 1.0 Pro Fast»); the id itself when it isn't
 * there. The run card showed «fal-ai/bytedance/seedance/v1/pro/fast/text-to-video» until the first poll and after a
 * relaunch.
 */
export const modelName = (id: string, title?: string): string => videoModelTitle(id) ?? falModel(id)?.title ?? title ?? id;

/** The model a job card names: its request's model (the server's view has its title, and nothing after a relaunch). */
export const jobModelId = (job: Pick<PointJob, "model" | "input">): string => job.input?.model || job.model;

/** A new paid take from an existing card, including after a provably terminal provider result. */
export async function newPointVariant(job: PointJob): Promise<PointJob | undefined> {
	if (!job.input) return;
	const backend = job.backend ?? job.input.backend ?? "modal";
	const input = { ...job.input, backend };
	const projectId = job.projectId ?? EditorCore.getInstance().project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new Error("Open the source project before creating a variant.");
	return startCardVariant({ id: job.id, projectId, backend }, async () => {
		const { cost, account } = await quotePoint(input, true);
		if (!account) throw new Error("Reconnect the generation service and check its price.");
		const consent = await approveSpend(modelName(jobModelId(job), job.title), cost, job.prompt, backend, { scope: { backend, account } });
		return consent?.usd == null ? undefined : { allowed: consent.usd, variantAccount: account };
	}, (purchase) => usePoint.getState().start(input, {
		...purchase, again: true, projectId, sceneId: job.sceneId, replaces: job.replaces,
	}));
}

function reportedCharge(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function pointJobPrice(job: PointJob, translate: (message: string) => string): string {
	if (jobModelId(job).startsWith("own/")) return translate("Own card");
	if ((job.backend ?? job.input?.backend) !== "modal") return usd(job.cost);
	if (job.state === "failed") {
		const charged = reportedCharge(job.chargedUsd);
		return charged === undefined ? "—" : usd(charged);
	}
	return isActive(job) ? `≈ ${usd(job.cost)}` : usd(job.cost);
}

/** What a generation makes, in a line («Video · Seedance 2.0 Mini · 5 s · 9:16»). */
function describeInput(input: PointInput): string {
	const kind = input.kind === "image" ? "Picture" : input.kind === "audio" ? "Audio" : "Video";
	return [t(kind), modelName(input.model, input.model.split("/").slice(1).join(" ")), input.duration_seconds ? `${input.duration_seconds} s` : "", input.aspect_ratio ?? "", input.quality ?? ""].filter(Boolean).join(" · ");
}

/** The price shown on the Generate button (nothing is spent). */
export async function estimatePoint(input: PointInput): Promise<number> {
	return (await quotePoint(input)).cost;
}

/**
 * The price with its standing: `exact` is what will be charged (WaveSpeed's own quote), otherwise a «from» price; an own
 * card's row has its parts and its wait (`own`: always «≈»).
 */
export async function quotePoint(input: PointInput, forVariant = false, signal?: AbortSignal): Promise<{ cost: number; exact: boolean; own?: OwnQuote; account?: string }> {
	const r = await api<{ cost?: number; exact?: boolean; own?: OwnQuote; error?: string; account?: string }>(forVariant ? "estimate-variant" : "estimate", { method: "POST", signal, body: JSON.stringify(input) });
	if (typeof r?.cost !== "number" || !Number.isFinite(r.cost) || r.cost < 0) throw new Error(r?.error ?? "The generation price is unavailable.");
	return { cost: r.cost, exact: r.exact === true, ...(r.own ? { own: r.own } : {}), ...(r.account ? { account: r.account } : {}) };
}

/** A picture from the project, sent to fal as a reference (30 MB at most); returns its id. */
export async function pointReference(file: Blob, kind: Kind): Promise<string> {
	return (await pointUpload(file, kind)).id;
}

/**
 * A picture, clip or sound sent to fal for a generation: its id and (clips, sounds) its seconds. `trim` sends only
 * that piece of the file (a clip as the timeline plays it); a sound can come from a clip (its own sound).
 */
export async function pointUpload(file: Blob, kind: Kind, trim?: { from: number; length: number }, signal?: AbortSignal): Promise<{ id: string; seconds?: number }> {
	signal?.throwIfAborted();
	const type = file.type || (kind === "image" ? "image/png" : kind === "audio" ? "audio/mpeg" : "video/mp4");
	const range = trim ? `&from=${trim.from.toFixed(3)}&length=${trim.length.toFixed(3)}` : "";
	// A clip or sound that is big, or only a piece of its file: the file goes up once by the streaming upload (the one the
	// lipsync and the voice use) and the piece is cut on this Mac. As a request body it was read into memory whole and
	// refused above 1 GB: «too big» for ten seconds of a one-hour source.
	let where = "";
	let body: Blob | undefined = file;
	if (kind !== "image" && (trim || file.size > BODY_LIMIT)) {
		const named = file instanceof File ? file : new File([file], kind === "video" ? "clip.mp4" : "sound.m4a", { type });
		const sent = await uploadOnce(`ref:${named.name}:${named.size}:${named.lastModified}`, named);
		signal?.throwIfAborted();
		where = `&fileId=${sent.fileId}`;
		body = undefined;
	}
	const res = await fetch(`/api/cloud/reference?kind=${kind}&type=${encodeURIComponent(type)}${range}${where}`, { method: "POST", headers: { "X-Studio": "1", "Content-Type": "application/octet-stream" }, body, signal });
	const data = (await res.json().catch(() => ({}))) as { assetId?: string; seconds?: number; error?: string };
	if (!res.ok || !data.assetId) throw new Error(data.error || (kind === "image" ? "The reference picture wasn't sent. Try again." : "The file wasn't sent. Try again."));
	return { id: data.assetId, ...(typeof data.seconds === "number" ? { seconds: data.seconds } : {}) };
}

export async function pointModels(kind: Kind, mode?: VideoMode | "all", backend?: GenerationBackend): Promise<PointModel[]> {
	const query = new URLSearchParams();
	if (mode) query.set("mode", mode);
	if (backend) query.set("service", backend);
	const data = await api<{ models?: PointModel[] }>(`models/${kind}${query.size ? `?${query}` : ""}`);
	return (data.models ?? []).filter((m) => m.kind === kind);
}

const imported = new Map<string, { pending: Promise<MediaAsset>; saved?: MediaAsset; failed?: boolean }>();
export const resultMediaId = (jobId: string, index = 0): string => "ai-result-" + jobId + "-" + index;

/** A finished result in the project's Media (once; the same file is reused afterwards). */
export async function resultToMedia(job: PointJob, index = 0): Promise<MediaAsset> {
	const key = `${job.id}:${index}`;
	const ed = EditorCore.getInstance();
	const projectId = job.projectId ?? ed.project.getActiveOrNull()?.metadata.id;
	const previous = imported.get(key);
	if (previous && !previous.failed) {
		if (!previous.saved) return previous.pending;
		const id = previous.saved.id;
		if (ed.project.getActiveOrNull()?.metadata.id === projectId) {
			const known = ed.media.getAssets().find((asset) => asset.id === id);
			if (known) return known;
		} else if (projectId) {
			const known = await storageService.loadMediaAsset({ projectId, id });
			if (known) return known;
			if (imported.get(key) !== previous) return resultToMedia(job, index);
		}
	}
	const entry: NonNullable<ReturnType<typeof imported.get>> = { pending: importResult(job, index, projectId) };
	imported.set(key, entry);
	void entry.pending.then(
		(asset) => { entry.saved = asset; },
		() => { entry.failed = true; },
	);
	return entry.pending;
}

/** Whether the result of a generation was asked for: its import started (it then ends the job, or fails it). */
export const importStarted = ({ jobId, index = 0 }: { jobId: string; index?: number }) => imported.has(`${jobId}:${index}`);

/**
 * Retry of a job whose finished result could not be brought into Media: it shows again and the result is imported once
 * more. The generation is paid for already — a second one is never started for it.
 */
export function retryImport({ job, index = 0 }: { job: PointJob; index?: number }) {
	const id = `ai:${job.id}`;
	jobCenter.update(id, { status: "running", progress: 0.97, retry: undefined, message: undefined });
	void resultToMedia(job, index).then(
		(asset) => {
			if (useJobsStore.getState().jobs.find((j) => j.id === id)?.status === "running") jobCenter.finish(id, asset.name);
		},
		() => {}, // importResult has already failed the job with its reason and put the retry back
	);
}

async function importResult(job: PointJob, index: number, projectId: string | undefined): Promise<MediaAsset> {
	// Its placeholder in Media (src/jobs/point-source.ts) is taken over: the same id, the same spot.
	const placeholder = index === 0 ? useJobsStore.getState().jobs.find((j) => j.id === `ai:${job.id}`) : undefined;
	try {
		return await importResultBody({ job, index, placeholder, projectId });
	} catch (error) {
		// A finished generation that could not be brought into Media must not stay «running» for ever (its Media tile
		// breathing, nothing to cancel): it comes back as failed with its reason, and Retry only brings the result in again.
		if (placeholder?.status === "running") {
			const reason = error instanceof Error ? error.message : "";
			jobCenter.fail(placeholder.id, reason || "The result couldn't be added to Media.");
			jobCenter.update(placeholder.id, { retry: () => retryImport({ job, index }) });
		}
		throw error;
	}
}

async function importResultBody({ job, index, placeholder, projectId }: { job: PointJob; index: number; placeholder: Job | undefined; projectId: string | undefined }): Promise<MediaAsset> {
	const ed = EditorCore.getInstance();
	const assetId = placeholder?.place?.media?.assetId ?? resultMediaId(job.id, index);
	const previous = !projectId ? undefined : ed.project.getActiveOrNull()?.metadata.id === projectId
		? ed.media.getAssets().find((asset) => asset.id === assetId)
		: await storageService.loadMediaAsset({ projectId, id: assetId });
	if (previous) {
		if (placeholder?.status === "running") jobCenter.finish(placeholder.id, previous.name);
		return previous;
	}
	const f = job.files[index];
	if (!f) throw new Error("This result has no file.");
	// Use the requested name when the generator supplied one.
	const own = job.input?.name?.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 60);
	const ext = f.name.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
	const name = own ? `${own}${index ? ` ${index + 1}` : ""}${ext}` : f.name;
	const download = await downloadMediaFile({ url: `/api/cloud/file/${job.id}/${index}`, name, headers: { "X-Studio": "1" } }).catch((error: unknown) => {
		if (error instanceof MediaDownloadError && error.status === 404) throw new Error("The result is no longer on this Mac. Generate it again.");
		throw error;
	});
	try {
		const [processed] = await processMediaAssets({ files: [download.file] });
		if (!processed) throw new Error("The editor couldn't read this result.");
		if (!projectId) throw new Error(t("Open the project to add this result."));
		const asset = await ed.media.addMediaAsset({ projectId, asset: { ...processed, origin: "result", id: assetId }, useStoredFile: !!download.release });
		if (!asset) throw new Error("Not enough disk space.");
		if (placeholder?.status === "running") jobCenter.finish(placeholder.id, asset.name);
		return asset;
	} finally {
		await download.release?.().catch(() => {});
	}
}

/**
 * A finished result on the timeline at the playhead (and in Media). A clip made from a still of the timeline (AI video →
 * Image → the selected clip) takes the still's place: same start, the still goes (one ⌘Z brings it back) — check-flow,
 * 06.11: «↓» stacked the clip on a new track and left the picture under it.
 */
export async function resultToTimeline(job: PointJob, index = 0): Promise<MediaAsset> {
	const ed = EditorCore.getInstance();
	const projectId = job.projectId ?? ed.project.getActiveOrNull()?.metadata.id;
	const sceneId = ed.scenes.getActiveSceneOrNull()?.id;
	const asset = await resultToMedia(job, index);
	if (ed.project.getActiveOrNull()?.metadata.id !== projectId ||
		ed.scenes.getActiveSceneOrNull()?.id !== sceneId ||
		(job.replaces && job.sceneId && job.sceneId !== sceneId)) {
		throw new Error(t("The active timeline changed. The result is in Media."));
	}
	const still = job.replaces ? ed.timeline.getTrackById({ trackId: job.replaces.trackId })?.elements.find((e) => e.id === job.replaces?.elementId) : undefined;
	if (still && job.replaces) {
		placeOnTimeline(ed, asset, still.startTime / TICKS_PER_SECOND);
		ed.timeline.deleteElements({ elements: [{ trackId: job.replaces.trackId, elementId: job.replaces.elementId }] });
		return asset;
	}
	placeOnTimeline(ed, asset, ed.playback.getCurrentTime() / TICKS_PER_SECOND);
	return asset;
}
