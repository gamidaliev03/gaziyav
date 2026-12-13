import { parseStrictModalDailyLimit, type ModalDailyLimitChoice, type ModalModelReadiness } from "@/settings/modal-shared";
import crypto from "node:crypto";
import fs from "node:fs";
import { openAsBlob } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Answer, Output, Provider } from "@/ai/provider";
import type { RunOptions } from "@/fal/server";
import type { FalTask } from "@/fal/models";
import { paidMap } from "@/ai/paid-jobs";
import { CancelledError, StudioError, throwIfAborted } from "@/studio/server/errors";
import { ensureModalConnection, hasModalConnection, modalAccountMark, modalConnection, type ModalConnection } from "./connection";
import { MODAL_CLONE, MODAL_PREFIX, MODAL_TTS, modalBaseId, modalRawModel } from "./models";
import { modelPreparationStage } from "./preparation-stage";
import {
	acknowledgeModalStage, copyStagedModalOutput, modalResultScope, modalResultUrl, parseModalResult, pendingModalStage, readStagedOutput,
	stageModalOutputs, type ModalAsset,
} from "./results";
import { voiceDesignInfo } from "@/wavespeed/voice-design";
import { hasMadeSample, keepMadeSample } from "@/app/api/voice-sample/[id]/route";
import { addModalSpend, modalJobSpend, modalSpendJobId, recordModalJobSpend } from "./spend";

export { addModalSpend, modalSpent } from "./spend";

const HANDLE = "modal-file:";
type Asset = ModalAsset;
type ModalJob = {
	id: string;
	status?: string;
	stage?: string;
	progress?: number;
	started_at?: number | null;
	created_at?: number;
	timeout_seconds?: number;
	gpu_started_at?: number;
	weight_prep_started_at?: number;
	weight_prep_seconds?: number;
	weight_prep_budget_seconds?: number;
	tbdub_cpu_started_at?: number;
	tbdub_cpu_seconds?: number;
	tbdub_cpu_budget_seconds?: number;
	finished_at?: number | null;
	result_retention_policy?: number;
	outputs?: Asset[];
	cost_usd?: number;
	usd?: number;
	cost_estimate?: number;
	gpu?: string;
	error?: string;
};

const uploads = new Map<string, Asset>();
const localFiles = new Map<string, string>();
const uploadCache = new Map<string, string>();
const pendingUploads = new Map<string, { abort: AbortController; result: Promise<string>; followers: number }>();
const results = new Map<string, Asset>();

type PaidJob = { id: string; at: number; scope?: string; answer?: Answer; saved?: string[]; following?: boolean };
const paidJobs = paidMap<PaidJob>("modal");

/**
 * One paid job per request content. The POST that buys it is made once, and every caller that asks for the same
 * content follows that job instead of buying a second one (a double click, two windows drawing the same form, a
 * retried fetch). The Modal backend deduplicates by the idempotency key too, so a lost answer buys the same job, not
 * a new one. Keyed by the request's content, not by the caller's resume key: two callers that reach the same request
 * from different surfaces still share one paid job. The entry lives until the job is over: a caller that comes while
 * it runs joins it, a caller that comes after it is over starts a new take (that is what «another take» means).
 */
type Submission = {
	connection: ModalConnection;
	/** The POST that buys the job. It belongs to no caller: the job outlives the caller that started it. */
	posted: Promise<ModalJob>;
	/** The job the POST bought (null until it answers). */
	job: ModalJob | null;
	/** How many callers follow this job right now. */
	watchers: number;
	/** The job's own state, once it is known: a caller that comes after it is over starts a new take. */
	state?: string;
	/** The remote run was asked to stop (once: the answer is asked for once). */
	cancelled?: boolean;
	at: number;
};
const modalRuntime = globalThis as typeof globalThis & {
	gaziyavModalSubmissions?: Map<string, Submission>;
	gaziyavModalJobContact?: { connection: ModalConnection; at: number };
};

function recentlyReachedModal(connection: ModalConnection) {
	const proof = modalRuntime.gaziyavModalJobContact;
	return !!proof && proof.connection.baseUrl === connection.baseUrl && proof.connection.studioKey === connection.studioKey && Date.now() - proof.at < 8_000;
}
const submissions = modalRuntime.gaziyavModalSubmissions ??= new Map<string, Submission>();
/** An entry nobody follows any more is forgotten after this long (the paid jobs themselves are kept three hours). */
const SUBMISSION_TTL = 3 * 3600 * 1000;

const contentKey = (endpoint: string, input: Record<string, unknown>) =>
	crypto.createHash("sha256").update(`${endpoint}\n${JSON.stringify(input)}`).digest("hex");

/** Keep valid keys <= 200 chars intact; hash overlength or control-char keys without truncation. */
export function canonicalModalIdempotencyKey(key: string | undefined): string | undefined {
	if (key === undefined) return undefined;
	const trimmed = key.trim();
	if (!trimmed) return undefined;
	if (trimmed.length <= 200 && !/[\x00-\x1f\x7f]/.test(trimmed)) return trimmed;
	return `rk2:${crypto.createHash("sha256").update(trimmed).digest("hex")}`;
}

/** Look up a paid receipt before requesting a fresh reservation. runModal still verifies the receipt's owner. */
export function acceptedModalVoice(endpoint: string, input: Record<string, unknown>, resumeKey?: string) {
	const connection = modalConnection();
	if (!connection) return;
	const scope = modalResultScope(connection.baseUrl);
	const key = resumeKey ?? contentKey(endpoint, input);
	const row = paidJobs.get(`${scope}:${key}`) ?? paidJobs.get(key);
	const account = modalAccountMark(connection);
	if (row?.id && account && (!row.scope || row.scope === scope)) return { id: row.id, account };
}

function detail(body: unknown, fallback: string): string {
	if (typeof body === "string") return body.slice(0, 500);
	const d = (body as { detail?: unknown; error?: unknown })?.detail ?? (body as { error?: unknown })?.error;
	return typeof d === "string" ? d.slice(0, 500) : fallback;
}

/** A Modal HTTP answer that is not ok, with its status: 404 means "this job id does not exist any more". */
class ModalHttpError extends StudioError {
	constructor(message: string, readonly status: number) {
		super(message, { transient: status === 429 || status >= 500 });
	}
}

/** The workspace confirmed that the accepted job cannot produce a result. */
export class ModalTerminalError extends StudioError {}

class ModalControllerBusy extends StudioError {
	constructor(readonly retryAfterMs: number) {
		super("The Modal controller is busy. Try again shortly.");
	}
}

async function request<T>(c: ModalConnection, route: string, init: RequestInit = {}, timeout = 60, keepWaiting?: () => boolean): Promise<T> {
	const deadline = Date.now() + Math.min(timeout * 1000, 20_000);
	for (let attempt = 0; ; attempt++) {
		try {
			return await requestOnce<T>(c, route, init, timeout);
		} catch (error) {
			if (!(error instanceof ModalControllerBusy) || attempt >= 5) throw error;
			// This controller response guarantees the endpoint was never entered. Budget refusals
			// and ambiguous transport errors must not use the admission retry path.
			const floor = process.env.STUDIO_TEST === "1" ? 10 : 250;
			const delay = Math.max(error.retryAfterMs, floor * 2 ** attempt) + Math.floor(Math.random() * floor);
			if (Date.now() + delay >= deadline || keepWaiting?.() === false) throw error;
			await sleep(delay, init.signal ?? undefined);
			if (keepWaiting?.() === false) throw new CancelledError();
		}
	}
}

async function requestOnce<T>(c: ModalConnection, route: string, init: RequestInit, timeout: number): Promise<T> {
	const headers = new Headers(init.headers);
	headers.set("x-studio-key", c.studioKey);
	const timeoutSignal = AbortSignal.timeout(timeout * 1000);
	const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
	try {
		const response = await fetch(`${c.baseUrl}${route}`, { ...init, headers, signal });
		const text = await response.text();
		let body: unknown = null;
		try { body = text ? JSON.parse(text) : null; } catch { body = text; }
		if (!response.ok) {
			if ((response.status === 401 || response.status === 403) && recentlyReachedModal(c)) delete modalRuntime.gaziyavModalJobContact;
			if (response.status === 429 && response.headers.get("X-Gaziyav-Controller") === "busy") {
				const seconds = Number(response.headers.get("Retry-After") ?? 1);
				throw new ModalControllerBusy(Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000);
			}
			const refusal = (body as { detail?: { code?: string; cost_limit_usd?: number } } | null)?.detail;
			if (refusal?.code === "approved_max_usd_exceeded" && typeof refusal.cost_limit_usd === "number") {
				throw new StudioError("Modal pricing has changed. Review the new price and try again.", {
					key: "modal.approval_exceeded", vars: { usd: refusal.cost_limit_usd },
				});
			}
			if (response.status === 409 && refusal?.code === "idempotency_key_conflict") {
				throw new ModalTerminalError("This idempotency key was already used for a different Modal request.");
			}
			throw new ModalHttpError(`Modal: ${detail(body, `HTTP ${response.status}`)}`, response.status);
		}
		// A confirmed read of an actual job proves the same credential still reaches the controller.
		// A local receipt, a quote or an unauthenticated health check cannot provide that evidence.
		if (/^\/api\/jobs\/[^/]+$/.test(route) && (!init.method || init.method === "GET") && typeof (body as ModalJob | null)?.status === "string") {
			modalRuntime.gaziyavModalJobContact = { connection: c, at: Date.now() };
		}
		const jobRead = !init.method || init.method === "GET";
		const jobPath = jobRead ? /^\/api\/jobs\/([a-z0-9_-]+)$/i : init.method === "POST" ? /^\/api\/jobs\/([a-z0-9_-]+)\/cancel$/i : null;
		const submittedId = route === "/api/jobs" && init.method === "POST" ? (body as ModalJob | null)?.id : undefined;
		const jobId = jobPath?.exec(route)?.[1] ?? submittedId;
		if (typeof jobId === "string") recordModalJobSpend(jobId, body);
		return body as T;
	} catch (error) {
		if (init.signal?.aborted) throw new CancelledError();
		if (error instanceof StudioError) throw error;
		throw new StudioError(`Modal is not reachable: ${(error as Error).message.slice(0, 240)}`, { transient: true });
	}
}

const jsonHeaders = { "Content-Type": "application/json" };
/** Resolves with the promise, or rejects with CancelledError as soon as the caller aborts (the shared work goes on). */
function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) return Promise.reject(new CancelledError());
	return new Promise<T>((resolve, reject) => {
		const stop = () => reject(new CancelledError());
		signal.addEventListener("abort", stop, { once: true });
		promise.then(
			(value) => { signal.removeEventListener("abort", stop); resolve(value); },
			(error) => { signal.removeEventListener("abort", stop); reject(error); },
		);
	});
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
	if (signal?.aborted) return reject(new CancelledError());
	const stop = () => { clearTimeout(timer); reject(new CancelledError()); };
	const timer = setTimeout(() => {
		signal?.removeEventListener("abort", stop);
		resolve();
	}, ms);
	signal?.addEventListener("abort", stop, { once: true });
});

export function hasModalKey(): boolean {
	return hasModalConnection();
}

export interface ModalVoicePreset {
	id: string;
	language: string;
	language_name: string;
	gender: string;
	age: string;
	timbre: string;
	delivery: string;
	instruct: string;
	sample_ready: boolean;
	sample_url?: string | null;
}

export async function listModalVoicePresets(language: string): Promise<{ total: number; items: ModalVoicePreset[] }> {
	const c = await ensureModalConnection();
	const first = await request<{ total: number; items: ModalVoicePreset[] }>(c, `/api/voice-presets?language=${encodeURIComponent(language)}&limit=100`);
	const items = [...first.items];
	while (items.length < first.total) {
		const page = await request<{ items: ModalVoicePreset[] }>(c, `/api/voice-presets?language=${encodeURIComponent(language)}&limit=100&offset=${items.length}`);
		if (!page.items.length) break;
		items.push(...page.items);
	}
	return { total: first.total, items };
}

export async function makeModalVoicePresetSample(id: string): Promise<{ cached: boolean; deduplicated?: boolean; job: ModalJob | null }> {
	if (!voiceDesignInfo(id)) throw new StudioError("Unknown synthetic VoiceDesign preset.");
	const c = await ensureModalConnection();
	return request(c, `/api/voice-presets/${encodeURIComponent(id)}/sample`, { method: "POST" }, 90);
}

export async function getModalVoiceJob(id: string): Promise<ModalJob> {
	if (!/^[\w-]+$/.test(id)) throw new StudioError("Unknown Modal job.");
	const c = await ensureModalConnection();
	return request(c, `/api/jobs/${encodeURIComponent(id)}`);
}

export async function fetchModalVoicePreset(id: string, signal?: AbortSignal): Promise<Response> {
	if (!voiceDesignInfo(id)) throw new StudioError("Unknown synthetic VoiceDesign preset.");
	const c = await ensureModalConnection();
	const preset = await request<ModalVoicePreset>(c, `/api/voice-presets/${encodeURIComponent(id)}`, { signal });
	if (!preset.sample_ready) throw new StudioError("The voice sample is not ready yet.");
	const suffix = preset.sample_url && new RegExp(`^/api/files/voice-presets/${id}/sample\\.(wav|m4a)$`).test(preset.sample_url) ? preset.sample_url : `/api/files/voice-presets/${encodeURIComponent(id)}/sample.wav`;
	const response = await fetch(`${c.baseUrl}${suffix}`, {
		headers: { "x-studio-key": c.studioKey },
		signal: signal ?? AbortSignal.timeout(60_000),
	});
	if (!response.ok) throw new StudioError(`Modal: ${detail(await response.text(), `HTTP ${response.status}`)}`);
	const headers = new Headers(response.headers);
	headers.set("Content-Type", "audio/wav");
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

let sampleSync: Promise<void> | null = null;

export function syncModalVoicePresetSamples(): Promise<void> {
	if (!sampleSync) sampleSync = (async () => {
		for (const language of ["english", "russian"]) {
			const listed = await listModalVoicePresets(language);
			for (const preset of listed.items.filter((item) => item.sample_ready)) {
				const key = `made:${MODAL_TTS}|${preset.id}`;
				if (hasMadeSample(key)) continue;
				const response = await fetchModalVoicePreset(preset.id);
				keepMadeSample(key, new Uint8Array(await response.arrayBuffer()), response.headers.get("Content-Type") ?? "audio/wav");
			}
		}
	})().finally(() => { sampleSync = null; });
	return sampleSync;
}

export async function uploadToModal(file: string, signal?: AbortSignal, expectedAccount?: string): Promise<string> {
	throwIfAborted(signal);
	const stat = fs.statSync(file, { throwIfNoEntry: false });
	if (!stat?.isFile()) throw new StudioError("A file for this job is no longer on this Mac. Pick it again.");
	const c = await ensureModalConnection();
	const account = modalAccountMark(c);
	if (expectedAccount && account !== expectedAccount) throw new StudioError("The Modal workspace changed. Check the price before submitting.");
	const mark = `${account}|${file}|${stat.size}|${stat.mtimeMs}`;
	throwIfAborted(signal);
	const cached = uploadCache.get(mark);
	if (cached) return cached;
	let pending = pendingUploads.get(mark);
	if (!pending) {
		const abort = new AbortController();
		pending = { abort, result: sendReference(c, file, mark, abort.signal), followers: 0 };
		pendingUploads.set(mark, pending);
	}
	pending.followers++;
	try {
		return await withAbort(pending.result, signal);
	} finally {
		if (--pending.followers === 0) {
			pendingUploads.delete(mark);
			pending.abort.abort();
		}
	}
}

async function sendReference(c: ModalConnection, file: string, mark: string, signal: AbortSignal): Promise<string> {
	const form = new FormData();
	form.append("file", await openAsBlob(file), path.basename(file));
	const asset = await request<Asset>(c, "/api/upload", { method: "POST", body: form, signal }, 600);
	throwIfAborted(signal);
	if (!asset.rel) throw new StudioError("Modal accepted the file without its handle.");
	const handle = `${HANDLE}${asset.rel}`;
	uploads.set(handle, asset);
	localFiles.set(handle, file);
	uploadCache.set(mark, handle);
	if (uploadCache.size > 500) uploadCache.delete(uploadCache.keys().next().value as string);
	return handle;
}

const isHandle = (value: unknown): value is string => typeof value === "string" && value.startsWith(HANDLE);
const assetFor = (handle: string): Asset => uploads.get(handle) ?? { rel: handle.slice(HANDLE.length), name: path.basename(handle) };
const handles = (value: unknown): Asset[] => {
	if (isHandle(value)) return [assetFor(value)];
	if (Array.isArray(value)) return value.flatMap(handles);
	return [];
};
const first = (input: Record<string, unknown>, names: string[]): unknown => {
	for (const name of names) if (input[name] !== undefined && input[name] !== null && input[name] !== "") return input[name];
	return undefined;
};
const putAssets = (target: Record<string, Asset[]>, slot: string, value: unknown) => {
	const files = handles(value);
	if (files.length) target[slot] = files;
};

const LEGACY: Record<string, string> = {
	"own/qwen-image-21": "qwen-image-2.1",
	"own/h3-image": "h3-image",
	"own/h3-image-quick": "h3-image-quick",
	"own/minimax-h3-t2v": "h3-video",
	"own/minimax-h3-t2v-quick": "h3-video-quick",
	"own/qwen3-tts": "qwen3-tts",
	"own/qwen3-tts-clone": "qwen3-tts",
	"own/qwen3-tts-design": "qwen3-tts",
	"modal/qwen3-tts-design": "qwen3-tts",
	"own/latentsync16": "latentsync-1.6",
};

function modelFor(endpoint: string) {
	let id = modalBaseId(endpoint);
	const legacyBase = endpoint.replace(/-extend$/, "");
	id = LEGACY[legacyBase] ?? LEGACY[id] ?? id;
	if (endpoint === MODAL_CLONE || LEGACY[endpoint] === "qwen3-tts") id = "qwen3-tts";
	const raw = modalRawModel(id) ?? modalRawModel(id.replace(/-extend$/, ""));
	if (!raw) throw new StudioError(`This saved model is not available on Modal: ${endpoint}. Pick its open-source replacement in the model list.`);
	return raw;
}

const LANGUAGES: Record<string, string> = { auto: "Auto", ru: "Russian", en: "English", zh: "Chinese", ja: "Japanese", ko: "Korean", de: "German", fr: "French", es: "Spanish", it: "Italian", pt: "Portuguese" };

function makeRequest(endpoint: string, input: Record<string, unknown>, output: Output, resumeKey?: string) {
	const model = modelFor(endpoint);
	const inputs: Record<string, Asset[]> = {};
	const params: Record<string, unknown> = {};
	const allowed = new Set(model.params ?? []);
	const send = (name: string, value: unknown) => { if (allowed.has(name) && value !== undefined && value !== null && value !== "") params[name] = value; };

	for (const name of allowed) if (input[name] !== undefined) send(name, input[name]);
	send("prompt", input.prompt);
	send("negative", first(input, ["negative", "negative_prompt"]));
	send("aspect", first(input, ["aspect", "aspect_ratio"]));
	send("duration", input.duration_seconds);
	send("duration_max", input.duration_seconds);
	send("audio", input.generate_audio);
	send("steps", first(input, ["steps", "num_inference_steps"]));
	send("seed", input.seed);
	if (model.kind === "video") {
		const requested = String(first(input, ["resolution", "resolution_max", "quality"]) ?? model.defaults?.resolution ?? model.defaults?.resolution_max ?? "720p").toLowerCase();
		const resolution = requested === "480p" ? "480p" : "720p";
		send("resolution", resolution);
		send("resolution_max", resolution);
	}

	if (model.kind === "image" || model.kind === "image_edit") putAssets(inputs, "images", first(input, ["images", "image", "image_url", "reference_images"]));
	if (model.kind === "video") {
		if (model.task === "h3_reference") {
			putAssets(inputs, "ref_images", first(input, ["ref_images", "images", "reference_images", "image", "image_url"]));
			putAssets(inputs, "ref_videos", first(input, ["ref_videos", "videos", "video", "video_url"]));
			putAssets(inputs, "ref_audios", first(input, ["ref_audios", "audios", "audio", "audio_url"]));
		} else if (model.task === "h3_extend") {
			// The extend adapter takes the SOURCE clip: it takes the clip's last frame itself and stitches the
			// audio of the clip back to the new part (studio/video_extend.py). A frame instead of the clip
			// leaves the adapter nothing to stitch — the job ends with «Extend требует исходное видео».
			putAssets(inputs, "video", first(input, ["video", "video_url"]));
		} else {
			putAssets(inputs, "first_frame", first(input, ["first_frame", "image", "image_url", "first_frame_url"]));
			putAssets(inputs, "last_frame", first(input, ["last_frame", "end", "end_image", "last_frame_url"]));
		}
	}
	if (model.kind === "lipsync") {
		putAssets(inputs, "video", first(input, ["video", "video_url"]));
		putAssets(inputs, "audio", first(input, ["audio", "audio_url"]));
	}
	if (model.kind === "tts") {
		send("tts_text", first(input, ["tts_text", "text"]));
		const language = first(input, ["tts_language", "language"]);
		if (language !== undefined) send("tts_language", LANGUAGES[String(language).toLowerCase()] ?? language);
		send("tts_instruct", first(input, ["tts_instruct", "style_instruction", "instruct"]));
		send("tts_ref_text", first(input, ["tts_ref_text", "reference_text"]));
		const voice = first(input, ["voice", "voice_id", "tts_speaker"]);
		const voiceFile = isHandle(voice) ? voice : isHandle(input.audio) ? input.audio : undefined;
		if (endpoint === MODAL_CLONE || endpoint === "own/qwen3-tts-clone" || voiceFile || input.cloned === true) {
			send("tts_mode", "clone");
			putAssets(inputs, "audio", voiceFile ?? input.audio);
		} else if (endpoint === "own/qwen3-tts-design" || endpoint === "modal/qwen3-tts-design" || input.tts_mode === "design" || input.design === true) {
			send("tts_mode", "design");
		} else {
			send("tts_mode", "preset");
			send("tts_speaker", voice);
		}
	}
	// The idempotency key always goes with the request: it is what lets the backend answer a lost answer with the
	// same job instead of buying a second one. Overlength keys are hashed without truncation.
	return { model_id: model.id, params, inputs, meta: { gaziyavEndpoint: endpoint, output, idempotencyKey: canonicalModalIdempotencyKey(resumeKey) } };
}

/** A read-only planning request. Old or temporarily unavailable workspaces can still show their local estimate. */
export async function quoteModal(endpoint: string, input: Record<string, unknown>, output: Output, seconds?: number): Promise<number | null> {
	const connection = modalConnection();
	if (!connection) return null;
	const { model_id, params } = makeRequest(endpoint, input, output);
	// A generation's prompt or reference bytes are unnecessary for a hardware quote.
	delete params.prompt;
	delete params.negative;
	delete params.seed;
	const query = seconds == null ? "" : `?input_seconds=${encodeURIComponent(seconds)}`;
	try {
		const reply = await request<{ cost_usd?: number }>(connection, `/api/quote${query}`, {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model_id, params }),
		}, 8);
		return typeof reply.cost_usd === "number" && Number.isFinite(reply.cost_usd) && reply.cost_usd >= 0 ? reply.cost_usd : null;
	} catch {
		return null;
	}
}

/** A server-enforceable charge ceiling and the compute forecast from the same quote. */
export async function quoteModalReservation(endpoint: string, output: Output, input: Record<string, unknown>, seconds?: number, signal?: AbortSignal) {
	const connection = modalConnection();
	if (!connection) throw new StudioError("Connect Modal first: Settings → Services.");
	const { model_id, params } = makeRequest(endpoint, input, output);
	// Modal needs the text length and voice mode to price speech. The actual words and reference stay on this Mac.
	if (typeof params.tts_text === "string") params.tts_text = ".".repeat(Array.from(params.tts_text).length);
	delete params.prompt;
	delete params.negative;
	delete params.seed;
	delete params.tts_ref_text;
	delete params.tts_instruct;
	const query = seconds == null ? "" : `?input_seconds=${encodeURIComponent(seconds)}`;
	const reply = await request<{ cost_usd?: number; cost_limit_usd?: number; capabilities?: { approved_max_usd?: boolean } }>(connection, `/api/quote${query}`, {
		method: "POST", headers: jsonHeaders, body: JSON.stringify({ model_id, params }), signal,
	}, 45);
	const limit = reply.cost_limit_usd;
	if (reply.capabilities?.approved_max_usd !== true || typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
		throw new StudioError("Update the Modal workspace in Settings → Services to confirm this price.");
	}
	const account = modalAccountMark(connection);
	if (!account) throw new StudioError("Connect Modal first: Settings → Services.");
	const cost = reply.cost_usd;
	return { usd: limit, account, forecast: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null };
}

function answerFor(jobId: string, job: ModalJob, output: Output, connection: ModalConnection): Answer {
	const outputs = (job.outputs ?? []).filter((item) => !!item.rel);
	if (!outputs.length) throw new StudioError("Modal finished without a file.");
	const scope = modalResultScope(connection.baseUrl);
	if (job.result_retention_policy === 1) void stageResult(connection, jobId, outputs).catch(() => { /* saving retries the same transfer */ });
	const urls = outputs.map((asset, index) => {
		const url = modalResultUrl(jobId, index, scope);
		results.set(url, asset);
		return url;
	});
	const usd = typeof job.cost_usd === "number" ? job.cost_usd : typeof job.usd === "number" ? job.usd : typeof job.cost_estimate === "number" ? job.cost_estimate : undefined;
	// The job's id travels with the answer: it is what tells the ledger that this generation was already paid for.
	if (output === "image") return { images: urls.map((url) => ({ url })), job: jobId, ...(usd !== undefined ? { usd } : {}) };
	if (output === "audio") return { audio: { url: urls[0] }, job: jobId, ...(usd !== undefined ? { usd } : {}) };
	return { video: { url: urls[0] }, job: jobId, ...(usd !== undefined ? { usd } : {}) };
}

/**
 * Asks Modal to stop a job and answers with the job's own state from the reply. The backend answers 200 only with a
 * terminal job (done / error / canceled — it really cancels the Function Call first); 404 means its record is gone;
 * 502/503 or a network drop mean the cancel was not confirmed. `"missing"`: the id can never be followed again.
 * `null`: no confirmation — the remote job may still be running, so the caller keeps its id and a retry follows it.
 */
export async function cancelModalJob(id: string, connection?: ModalConnection): Promise<ModalJob | "missing" | null> {
	try {
		const c = connection ?? await ensureModalConnection();
		return await request<ModalJob>(c, `/api/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" }, 15);
	} catch (error) {
		if (error instanceof ModalHttpError && error.status === 404) return "missing";
		return null;
	}
}

const isExtend = (endpoint: string) => endpoint.endsWith("/extend") || (endpoint.startsWith("own/") && endpoint.endsWith("-extend"));

/**
 * Whether the model's own adapter takes the SOURCE clip (and takes the last frame itself). The H3 extend adapter
 * does: it needs the clip to stitch the audio back to the new part. A frame in its place leaves it nothing to
 * stitch, and the job ends with «Extend требует исходное видео».
 */
function takesSourceClip(endpoint: string): boolean {
	try {
		return modelFor(endpoint).task === "h3_extend";
	} catch {
		return false;
	}
}

async function continueFromLastFrame(input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
	const handle = first(input, ["video", "video_url"]);
	if (!isHandle(handle)) throw new StudioError("Pick the clip to continue.");
	const source = localFiles.get(handle);
	if (!source || !fs.existsSync(source)) throw new StudioError("The clip to continue is no longer on this Mac. Pick it again.");
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gz-modal-extend-"));
	try {
		const still = path.join(directory, "last.jpg");
		const { lastFrame } = await import("@/studio/server/media");
		await lastFrame(source, still, signal);
		const frame = await uploadToModal(still, signal);
		const next: Record<string, unknown> = { ...input, first_frame: frame };
		delete next.video;
		delete next.video_url;
		return next;
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
}

/**
 * The POST that buys the job. It belongs to no caller: the job outlives the caller that started it, and a lost answer
 * is not a lost job — the same idempotency key buys the same job, so the request is made once more.
 */
async function postJob(c: ModalConnection, endpoint: string, input: Record<string, unknown>, output: Output, key: string, o: RunOptions, keepWaiting: () => boolean): Promise<ModalJob> {
	let prepared = input;
	// A model that takes the clip itself gets the clip (its adapter takes the last frame); the others get the frame
	// this Mac takes.
	if (isExtend(endpoint) && !takesSourceClip(endpoint)) {
		o.onStatus?.("Taking the clip's last frame");
		prepared = await continueFromLastFrame(input);
	}
	o.onStatus?.("Preparing the model on Modal");
	const payload = {
		...makeRequest(endpoint, prepared, output, key),
		...(o.approvedMaxUsd === undefined ? {} : { approved_max_usd: o.approvedMaxUsd }),
	};
	for (let attempt = 1; ; attempt++) {
		try {
			const created = await request<ModalJob>(c, "/api/jobs", { method: "POST", headers: jsonHeaders, body: JSON.stringify(payload) }, 90, keepWaiting);
			if (!created.id) throw new StudioError("Modal did not accept the job.");
			return created;
		} catch (error) {
			// The answer was lost on the way: the job may already have been bought. The same idempotency key buys the
			// same job (the backend knows it), so the request is made once more — never with a new key.
			if (attempt >= 2 || (error instanceof ModalHttpError && error.status === 429) || !(error instanceof StudioError) || !error.transient) throw error;
			await sleep(1500);
		}
	}
}

/** A cancel answer that really ends the job: nothing of it can be followed any more. */
const isFinalState = (state: ModalJob | "missing" | null) =>
	state === "missing" || (!!state && ["done", "error", "failed", "canceled", "cancelled"].includes(String(state.status ?? "")));

/** The remote run of this job is stopped once: the answer is asked for once. */
function cancelSubmission(sub: Submission, jobId: string, connection: ModalConnection) {
	if (sub.cancelled) return;
	sub.cancelled = true;
	void cancelModalJob(jobId, connection);
}

/** The last editor window is closing. Ask Modal to stop every generation the process still follows. */
export async function stopModalJobsOnClose() {
	const active = [...submissions.values()].filter((sub) => !sub.state && !sub.cancelled && sub.watchers > 0);
	await Promise.allSettled(active.map(async (sub) => {
		sub.cancelled = true;
		const pending = sub.job ?? await sub.posted;
		await cancelModalJob(pending.id, sub.connection);
	}));
}

/** The submission of this content is over: the next press of the same content starts a new take. */
function closeSubmission(identity: string, sub: Submission, state: string) {
	sub.state = state;
	if (submissions.get(identity) === sub) submissions.delete(identity);
}

/** The job id of a submission, when its POST answers (the caller waits a few seconds at most, not for the network). */
async function settleJob(posted: Promise<ModalJob>): Promise<string | null> {
	let timer: { unref?: () => void } | undefined;
	const limit = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), 3000) as unknown as { unref?: () => void };
		timer.unref?.();
	});
	const job = await Promise.race([posted.then((j) => j, () => null), limit]);
	return job?.id ?? null;
}

export async function runModal(endpoint: string, input: Record<string, unknown>, output: Output, o: RunOptions = {}): Promise<Answer> {
	throwIfAborted(o.signal);
	const inputIdentity = contentKey(endpoint, input);
	const baseKey = o.resumeKey ?? inputIdentity;
	const c = await ensureModalConnection({ deployIfMissing: !o.resumeJobId });
	throwIfAborted(o.signal);
	if (o.expectedAccount && modalAccountMark(c) !== o.expectedAccount) {
		throw new StudioError("The Modal workspace changed. Check the price before submitting.");
	}
	const identity = `${modalAccountMark(c)}:${o.separateAttempt ? baseKey : inputIdentity}`;
	const scope = modalResultScope(c.baseUrl);
	const storageKey = `${scope}:${baseKey}`;
	const scoped = paidJobs.get(storageKey);
	const legacy = scoped ? undefined : paidJobs.get(baseKey);
	const cached = scoped ?? legacy;
	const reconnect = () => new StudioError("Reconnect the Modal workspace that accepted this generation to recover its result.");
	// An unsaved paid attempt on another workspace remains recoverable there.
	if (!cached && [...paidJobs].some(([key, row]) => row.scope && key === `${row.scope}:${baseKey}`)) throw reconnect();
	let verified: ModalJob | undefined;
	if (cached) {
		const owner = cached.scope ?? parseModalResult(answerUrls(cached.answer)[0])?.scope;
		if (owner && owner !== scope) throw reconnect();
		if (!owner) {
			// Older editors wrote the job ID without its workspace. A read-only lookup establishes
			// ownership before a retry may use, overwrite or cancel that job.
			try {
				verified = await request<ModalJob>(c, `/api/jobs/${encodeURIComponent(cached.id)}`, { signal: o.signal });
			} catch (error) {
				if (error instanceof ModalHttpError && error.status === 404) throw reconnect();
				throw error;
			}
			if (verified.id !== cached.id) throw reconnect();
		}
	}
	if (legacy) {
		paidJobs.set(storageKey, { ...legacy, scope, ...(verified ? { answer: undefined } : {}) });
		paidJobs.delete(baseKey);
	}
	const held: PaidJob | undefined = o.resumeJobId && cached?.id !== o.resumeJobId
		? { id: o.resumeJobId, at: Date.now(), scope } : cached;
	if (held?.answer && !verified) {
		o.onProgress?.(1);
		// The result was paid for already: its job id comes with it, so the ledger counts this generation once.
		return { ...held.answer, job: held.id };
	}
	const known = submissions.get(identity);
	const joinable = !!known && !known.state && (!held || known.job?.id === held.id) && Date.now() - known.at < SUBMISSION_TTL;
	const at = paidJobs.get(storageKey)?.at ?? held?.at ?? Date.now();
	let sub: Submission | undefined;
	let job: ModalJob;
	let abandoned = false;
	let reportedId: string | undefined;
	const reportSubmitted = (id: string) => {
		if (id === reportedId) return;
		reportedId = id;
		const statusUrl = `${c.baseUrl}/api/jobs/${encodeURIComponent(id)}`;
		o.onSubmitted?.({ endpoint, requestId: id, statusUrl, responseUrl: statusUrl, cancelUrl: `${statusUrl}/cancel` });
	};
	try {
		if (held) {
			// A job bought by an earlier attempt of this caller (or by a retry): follow it, never buy a second one.
			sub = joinable ? known! : { connection: c, posted: Promise.resolve({ id: held.id }), job: { id: held.id }, watchers: 0, at: Date.now() };
			if (!joinable) submissions.set(identity, sub);
			sub.watchers++;
			job = verified?.id === held.id ? verified : { id: held.id };
		} else if (joinable) {
			// The identical request is being sent right now (a double click, a second window, React's double mount):
			// wait for its job id and follow that job. One paid generation, two progress reporters.
			sub = known!;
			sub.watchers++;
			o.onStatus?.("The same generation is already being sent — following it");
			job = await withAbort(sub.posted, o.signal);
		} else {
			sub = { connection: c, posted: postJob(c, endpoint, input, output, baseKey, o, () => !o.signal?.aborted || (sub?.watchers ?? 0) > 1), job: null, watchers: 1, at: Date.now() };
			submissions.set(identity, sub);
			// The job id is kept the moment it is known: a retry (or another caller) follows it instead of buying a second one.
			void sub.posted.then(
				(j) => {
					sub!.job = j;
					if (!paidJobs.get(storageKey)) paidJobs.set(storageKey, { id: j.id, scope, at: Date.now(), following: true });
					// Nobody follows this job any more (its only caller stopped): the remote run is stopped too.
					if (sub!.watchers <= 0) cancelSubmission(sub!, j.id, c);
				},
				() => {
					// The POST failed for good: the next press may try again (with the same key: the backend knows it).
					if (submissions.get(identity) === sub) submissions.delete(identity);
				},
			);
			job = await withAbort(sub.posted, o.signal);
		}
		paidJobs.set(storageKey, { id: job.id, scope, at, following: true });
		reportSubmitted(job.id);
		const configured = Number(process.env.MODAL_MAX_JOB_SECONDS);
		const fallback = output === "video" ? 1200 : output === "audio" ? 300 : 600;
		const hardSeconds = Number.isFinite(configured) && configured > 0 ? Math.min(fallback, configured) : fallback;
		const minimum = process.env.STUDIO_TEST === "1" ? 0.05 : 30;
		const allowedSeconds = Math.min(hardSeconds, Math.max(minimum, o.timeoutSeconds ?? hardSeconds));
		const accepted = Date.now();
		// Bound both phases. Waiting for a worker consumes none of the user’s execution allowance.
		let queueStart = accepted;
		let queueSeconds = hardSeconds;
		let executionStart: number | undefined;
		let pollFailures = 0;
		for (;;) {
			throwIfAborted(o.signal);
			if (job.status === "done" && (job.finished_at || !("finished_at" in job))) { closeSubmission(identity, sub!, "done"); break; }
			const now = Date.now();
			if (job.created_at && job.created_at > 0 && Number.isFinite(job.created_at)) queueStart = Math.min(queueStart, job.created_at * 1000);
			// Match the controller’s bounded capacity wait when it advertises the worker timeout.
			if (job.timeout_seconds && Number.isFinite(job.timeout_seconds) && job.timeout_seconds > 0) {
				queueSeconds = 2 * Math.min(3600, job.timeout_seconds);
			}
			// Weight preparation and lip-sync preprocessing start on CPU. The GPU can then wait
			// for capacity again, while the worker record still says "running".
			const cpuStart = job.weight_prep_started_at || job.tbdub_cpu_started_at;
			const cpuSeconds = job.weight_prep_seconds ?? job.tbdub_cpu_seconds;
			const cpuBudget = job.weight_prep_budget_seconds || job.tbdub_cpu_budget_seconds || hardSeconds;
			const cpuOnly = !!cpuStart && !job.gpu_started_at;
			const queued = cpuOnly
				? cpuSeconds != null
				: executionStart === undefined && (!job.status || job.status === "queued") && !job.started_at;
			if (cpuOnly && cpuSeconds != null) {
				queueStart = Math.min(now, (cpuStart + cpuSeconds) * 1000);
			}
			if (!cpuOnly && !queued && executionStart === undefined) {
				const started = job.gpu_started_at || job.started_at;
				executionStart = started && started > 0 ? Math.min(now, started * 1000) : now;
			}
			let phaseOverdue = now - queueStart > queueSeconds * 1000;
			if (cpuOnly && !queued) phaseOverdue = now - cpuStart * 1000 > cpuBudget * 1000;
			else if (executionStart !== undefined) phaseOverdue = now - executionStart > allowedSeconds * 1000;
			const overallCap = Number.isFinite(configured) && configured > 0 && now - accepted > configured * 1000;
			if ((phaseOverdue || overallCap) && !["failed", "error", "canceled", "cancelled"].includes(job.status ?? "")) {
				const state = await cancelModalJob(job.id, c);
				if (state && state !== "missing" && state.status === "done") {
					// It finished while the deadline passed: keep the paid result instead of buying it again.
					job = { ...state, id: job.id };
					closeSubmission(identity, sub!, "done");
					break;
				}
				// A confirmed stop (or a lost record) starts from scratch on retry; a cancel that was not confirmed keeps
				// the id: the remote job may still be running, and a retry has to follow it, not buy a second one.
				if (isFinalState(state)) {
					paidJobs.delete(storageKey);
					closeSubmission(identity, sub!, "canceled");
				}
				if (!isFinalState(state)) throw new StudioError("Modal did not confirm the stop after the time limit. Retry follows the same job.");
				if (queued) throw new ModalTerminalError("The Modal job reached its queue time limit before generation started.");
				throw new ModalTerminalError("The Modal job reached its time limit and ended.", { key: "modal.timeout", vars: { seconds: Math.round(allowedSeconds) } });
			}
			if (job.status === "done") o.onStatus?.("Finalizing the job and its actual cost");
			if (job.status === "error" || job.status === "failed") {
				paidJobs.delete(storageKey);
				closeSubmission(identity, sub!, "error");
				throw new ModalTerminalError(job.error || "Modal did not finish this generation.");
			}
			if (job.status === "canceled" || job.status === "cancelled") {
				// Stopped (here or on another surface): a retry must be a new run, not a dead end on a canceled id.
				paidJobs.delete(storageKey);
				closeSubmission(identity, sub!, "canceled");
				throw new CancelledError();
			}
			const stage = queued ? "Queued on Modal" : job.stage;
			if (stage) o.onStatus?.(stage);
			if (!queued && typeof job.progress === "number" && !modelPreparationStage(stage)) o.onProgress?.(Math.max(0, Math.min(0.99, job.progress)));
			await sleep(process.env.STUDIO_TEST === "1" ? 30 : queued ? 4000 : 1200, o.signal);
			try {
				const polled = await request<ModalJob>(c, `/api/jobs/${encodeURIComponent(job.id)}`, { signal: o.signal }, 45);
				job = { ...polled, id: job.id };
				pollFailures = 0;
			} catch (error) {
				if (error instanceof ModalHttpError && error.status === 404) {
					// The backend no longer knows this job (a deploy or a store/volume reset swept its record). The id can
					// never be followed to a result: forget it so Retry starts ONE fresh run instead of a 404 loop for ever.
					paidJobs.delete(storageKey);
					closeSubmission(identity, sub!, "error");
					throw new ModalTerminalError("Modal no longer knows this job (its record was lost).", { key: "modal.job_gone" });
				}
				if (!(error instanceof StudioError) || !error.transient) throw error;
				if (++pollFailures >= 4) throw new StudioError("Modal is unreachable. Retry follows the same job.", { transient: true });
				o.onStatus?.("The connection dropped; the same Modal job is still being followed");
			}
		}
		if (!(job.outputs ?? []).some((item) => !!item.rel)) {
			// A job that ended without a file cannot be followed to a result: its row must not block a retry.
			paidJobs.delete(storageKey);
			closeSubmission(identity, sub!, "error");
			throw new ModalTerminalError("Modal finished without a file. Run it again.");
		}
		const answer = answerFor(job.id, job, output, c);
		paidJobs.set(storageKey, { id: job.id, scope, at, answer, saved: held?.saved ?? [], following: false });
		o.onProgress?.(1);
		return answer;
	} catch (error) {
		if (error instanceof CancelledError || o.signal?.aborted) {
			abandoned = true;
			// Another caller may be following this job: the remote run is theirs too and goes on.
			const others = (sub?.watchers ?? 1) - 1;
			const knownId = sub?.job?.id ?? (await settleJob(sub!.posted));
			if (knownId) reportSubmitted(knownId);
			if (others > 0) throw new CancelledError();
			if (!knownId) throw new StudioError("Modal has not confirmed the submission or cancellation. Retry checks the same job.");
			sub!.cancelled = true;
			const state = await cancelModalJob(knownId, c);
			if (state && state !== "missing" && state.status === "done") {
				// The job finished in the same moment as the cancel: return its paid result rather than throw it away.
				try {
					const answer = answerFor(knownId, state, output, c);
					paidJobs.set(storageKey, { id: knownId, scope, at, answer, saved: held?.saved ?? [], following: false });
					o.onProgress?.(1);
					return answer;
				} catch {
					paidJobs.delete(storageKey);
					throw new CancelledError();
				}
			}
			// A confirmed stop (or a job that is gone) starts from scratch on retry; a cancel that was not confirmed keeps
			// the id: the remote job may still be running, and a retry has to follow it, not buy a second one.
			if (!isFinalState(state)) throw new StudioError("Modal did not confirm cancellation. Retry follows the same job.");
			paidJobs.delete(storageKey);
			closeSubmission(identity, sub!, "canceled");
			throw new CancelledError();
		}
		throw error;
	} finally {
		const current = paidJobs.get(storageKey);
		if (current) {
			current.following = false;
			paidJobs.save();
		}
		// This caller leaves the job: the last one out stops the remote run (nobody wants its result).
		sub!.watchers = Math.max(0, sub!.watchers - 1);
		if (abandoned && sub!.watchers <= 0 && sub!.job) cancelSubmission(sub!, sub!.job.id, c);
	}
}

const answerUrls = (answer: Answer | undefined): string[] => [answer?.video?.url, answer?.audio?.url, answer?.image?.url, ...(answer?.images ?? []).map((x) => x.url)].filter((x): x is string => !!x);

async function downloadResultFile(c: ModalConnection, asset: Asset, signal?: AbortSignal): Promise<Response> {
	const route = `/api/files/${asset.rel.split("/").map(encodeURIComponent).join("/")}`;
	const headers = { "x-studio-key": c.studioKey };
	const timeout = AbortSignal.timeout(600_000);
	const downloadSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
	for (let attempt = 0; ; attempt++) {
		const headersWait = new AbortController();
		const timer = setTimeout(() => headersWait.abort(), 55_000);
		const response = await fetch(`${c.baseUrl}${route}`, { headers, signal: AbortSignal.any([downloadSignal, headersWait.signal]), redirect: "error" })
			.catch(() => null)
			.finally(() => clearTimeout(timer));
		if (response?.ok && response.body) return response;
		void response?.body?.cancel().catch(() => {});
		throwIfAborted(signal);
		if (response?.status === 410) throw new StudioError("This Modal result expired before it could be stored on this Mac.");
		const retryable = !response || response.status === 404 || response.status === 429 || response.status >= 500;
		if (!retryable || attempt >= 5 || downloadSignal.aborted) {
			throw new StudioError(response ? `Modal could not return the result (HTTP ${response.status}).` : "The Modal result could not be downloaded. Retry follows the same job.", { transient: retryable });
		}
		// A completed job may be visible before its files. Retry this GET on the same result after a network error as well.
		await sleep((attempt + 1) * (process.env.STUDIO_TEST === "1" ? 5 : 1000), downloadSignal);
	}
}

function acknowledgeResult(c: ModalConnection, id: string) {
	acknowledgeModalStage(modalResultScope(c.baseUrl), id, (record) => request(c, `/api/jobs/${encodeURIComponent(id)}/result-receipt`, {
		method: "POST",
		headers: jsonHeaders,
		body: JSON.stringify({ outputs: record.files.map(({ rel, bytes }) => ({ rel, bytes })) }),
	}, 15));
}

async function stageResult(c: ModalConnection, id: string, outputs: Asset[]) {
	const record = await stageModalOutputs({
		scope: modalResultScope(c.baseUrl), id, outputs, download: (asset) => downloadResultFile(c, asset),
	});
	acknowledgeResult(c, id);
	return record;
}

function noteSavedResult(url: string) {
	for (const [key, job] of paidJobs) {
		const urls = answerUrls(job.answer);
		if (!urls.includes(url)) continue;
		const saved = [...new Set([...(job.saved ?? []), url])];
		if (urls.every((item) => saved.includes(item))) paidJobs.delete(key);
		else paidJobs.set(key, { ...job, saved });
	}
}

export async function fetchModalResult(url: unknown, dest: string, signal?: AbortSignal, acceptedConnection?: ModalConnection): Promise<string> {
	throwIfAborted(signal);
	const ref = parseModalResult(url);
	if (!ref) throw new StudioError("Modal finished without a file.");
	const { scope, id, index } = ref;
	const transfer = scope ? pendingModalStage(scope, id) : undefined;
	const local = scope ? readStagedOutput(scope, id, index) ?? (transfer ? await withAbort(transfer, signal) : undefined) : undefined;
	if (scope && local) {
		await copyStagedModalOutput({ scope, id, index, record: local, dest, signal });
		if (acceptedConnection && scope === modalResultScope(acceptedConnection.baseUrl)) acknowledgeResult(acceptedConnection, id);
		else if (hasModalConnection()) void ensureModalConnection({ deployIfMissing: false }).then((c) => {
			if (scope === modalResultScope(c.baseUrl)) acknowledgeResult(c, id);
		}).catch(() => {});
		noteSavedResult(url as string);
		return dest;
	}

	const c = acceptedConnection ?? await ensureModalConnection({ deployIfMissing: false });
	const currentScope = modalResultScope(c.baseUrl);
	if (scope && scope !== currentScope) throw new StudioError("Reconnect the Modal workspace that produced this result to download it.");
	let asset = results.get(url as string);
	if (scope || !asset) {
		const job = await request<ModalJob>(c, `/api/jobs/${encodeURIComponent(id)}`, { signal }, 60);
		if (job.result_retention_policy === 1) {
			const record = await withAbort(stageResult(c, id, job.outputs ?? []), signal);
			await copyStagedModalOutput({ scope: currentScope, id, index, record, dest, signal });
			noteSavedResult(url as string);
			return dest;
		}
		asset = job.outputs?.[index];
		if (asset?.rel) results.set(url as string, asset);
	}
	if (!asset?.rel) throw new StudioError("This Modal result is no longer available.");
	const downloadSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(600_000)]) : AbortSignal.timeout(600_000);
	const response = await downloadResultFile(c, asset, downloadSignal);
	fs.mkdirSync(path.dirname(dest), { recursive: true });
	const temporary = `${dest}.${crypto.randomUUID()}.part`;
	try {
		await pipeline(Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>), fs.createWriteStream(temporary), { signal: downloadSignal });
		fs.renameSync(temporary, dest);
	} catch (error) {
		fs.rmSync(temporary, { force: true });
		throw error;
	}
	noteSavedResult(url as string);
	return dest;
}

const spendReceiptUnsupported = new Map<string, number>();
const spendReceiptRetryAt = new Map<string, number>();
const spendReceiptReads = new Map<string, Promise<number | undefined>>();

export function modalSpendReceiptsAvailable(connection: ModalConnection): boolean {
	return (spendReceiptUnsupported.get(connection.baseUrl) ?? 0) <= Date.now();
}

/** Only this receipt GET is safe for recovering a stopped or interrupted attempt. */
export async function readModalJobSpend(id: string, connection = modalConnection()): Promise<number | undefined> {
	if (!modalSpendJobId.test(id)) return;
	const known = modalJobSpend(id);
	if (known !== undefined || !connection || !modalSpendReceiptsAvailable(connection)) return known;
	const c = connection;
	const key = `${modalAccountMark(c)}:${id}`;
	const pending = spendReceiptReads.get(key);
	if (pending) return pending;
	const now = Date.now();
	if ((spendReceiptRetryAt.get(key) ?? 0) > now) return;
	for (const [attempt, expires] of spendReceiptRetryAt) if (expires <= now) spendReceiptRetryAt.delete(attempt);
	const read = (async () => {
		try {
			const body = await requestOnce<{ receipt?: unknown }>(c, `/api/jobs/${id}/spend`, {}, 3);
			const current = modalConnection();
			if (current?.baseUrl !== c.baseUrl || current.studioKey !== c.studioKey) return;
			const cost = recordModalJobSpend(id, body?.receipt, true);
			if (cost !== undefined) return cost;
			spendReceiptRetryAt.set(key, Date.now() + 1_500);
		} catch (error) {
			if (error instanceof ModalHttpError && error.status === 404) spendReceiptUnsupported.set(c.baseUrl, Date.now() + 15 * 60_000);
			else spendReceiptRetryAt.set(key, Date.now() + 60_000);
		}
	})();
	spendReceiptReads.set(key, read);
	try { return await read; } finally { spendReceiptReads.delete(key); }
}

export async function setModalDailyLimit(value: number | ModalDailyLimitChoice | { unlimited: true }, connection?: ModalConnection) {
	const parsed = parseStrictModalDailyLimit(value);
	if (!parsed) throw new StudioError("Enter a valid daily spend limit in whole cents.");
	const c = connection ?? await ensureModalConnection();
	const body = typeof value === "object" && value !== null && "unlimited" in value && value.unlimited === true
		? { unlimited: true }
		: { daily_cap_usd: parsed.usd };
	const stats = await request<Record<string, unknown>>(c, "/api/daily-cap", { method: "POST", headers: jsonHeaders, body: JSON.stringify(body) }, 15);
	if (stats.daily_cap_usd !== parsed.usd) throw new StudioError("Modal did not confirm the daily spend limit. Try again.");
	return stats;
}

export async function modalStats(connection?: ModalConnection) {
	const c = connection ?? await ensureModalConnection();
	try {
		return await request<Record<string, unknown>>(c, "/api/spend-summary", {}, 12);
	} catch (error) {
		if (!(error instanceof ModalHttpError) || error.status !== 404) throw error;
		return request<Record<string, unknown>>(c, "/api/stats", {}, 45);
	}
}

export async function verifyModalConnection(c: ModalConnection) {
	const [health, catalog] = await Promise.all([
		request<{ ok?: boolean; mode?: string; version?: string }>(c, "/api/health", {}, 45),
		request<{ models?: Array<{ id?: string; title?: string; gpu_label?: string; weight_cache?: string }> }>(c, "/api/catalog", {}, 45),
	]);
	if (health.ok !== true) throw new StudioError("The Modal backend did not pass its health check.");
	const modelReadiness = (Array.isArray(catalog.models) ? catalog.models : []).flatMap<ModalModelReadiness>(model => {
		if (!model?.id || typeof model.id !== "string") return [];
		const weights = model.weight_cache === "cached" || model.weight_cache === "first-run" ? model.weight_cache : undefined;
		return [{
			id: model.id,
			title: typeof model.title === "string" && model.title ? model.title : model.id,
			gpu: typeof model.gpu_label === "string" ? model.gpu_label : undefined,
			weights,
		}];
	});
	if (!modelReadiness.length) throw new StudioError("The Modal backend returned no usable models.");
	return { ok: true as const, version: health.version ?? "", models: modelReadiness.length, modelReadiness, baseUrl: c.baseUrl };
}

export async function checkModalConnection(options: Parameters<typeof ensureModalConnection>[0] = { deployIfMissing: false }) {
	const existing = await ensureModalConnection(options);
	return verifyModalConnection(existing);
}

/** Read-only check. A network error must never change the saved deployment or credentials. */
export async function probeModalConnection(connection: ModalConnection) {
	if (recentlyReachedModal(connection)) return null;
	try {
		try {
			const health = await request<{ ok?: boolean }>(connection, "/api/connection", {}, 45);
			if (health?.ok !== true) return "offline" as const;
		} catch (error) {
			// Existing personal deployments can be an earlier version than the editor.
			if (!(error instanceof ModalHttpError) || error.status !== 404) throw error;
			await request(connection, "/api/catalog", {}, 12);
		}
		return null;
	} catch (error) {
		if (error instanceof ModalHttpError && (error.status === 401 || error.status === 403)) return "auth" as const;
		return recentlyReachedModal(connection) ? null : "offline" as const;
	}
}

export const modalProvider: Provider = {
	id: "modal",
	label: "Modal",
	hasKey: hasModalKey,
	upload: uploadToModal,
	run: runModal,
	save: fetchModalResult,
	spend: addModalSpend,
};

export const runModalAsOwn = runModal;
export const uploadModalAsOwn = uploadToModal;
export { MODAL_TTS, MODAL_PREFIX };
