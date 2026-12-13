// AI image and AI video (Media → Generate, the agent, the AI Composition's pictures): the bundled Modal model catalog,
// local price estimates before a run, real Modal job costs, and result files saved on this Mac. GenerateInput and the
// schema field names remain compatible with existing callers; the provider executes every model on Modal.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { generationBackend } from "@/ai/backend-settings";
import type { GenerationBackend } from "@/ai/generation-backend";
import { type Provider, provider } from "@/ai/provider";
import { hasModalConnection, modalAccountMark, modalConnection, modalPairingMark } from "@/modal/connection";
import { modelPreparationStage } from "@/modal/preparation-stage";
import { fetchModalResult, ModalTerminalError, modalSpendReceiptsAvailable, probeModalConnection, quoteModal, quoteModalReservation, readModalJobSpend, uploadToModal } from "@/modal/provider";
import { scheduleModalSpendRecovery } from "@/modal/reconcile-spend";
import { modalJobSpend, modalSpendJobId } from "@/modal/spend";
import { genDefault } from "@/studio/server/providers/defaults";
import { keysReady } from "@/studio/server/providers/services";
import { generationCatalog, generationCatalogInfo, generationQuote, loadGenerationCatalog } from "@/wavespeed/gen-catalog-server";
import { checkWavespeedKey, hasWavespeedKey, uploadToWavespeed, wavespeedAccountMark, wavespeedHasAttempt, WaveSpeedTerminalError } from "@/wavespeed/server";
import { type WsField, type WsGenModel, wsDefaults, wsFromGeneric, wsInput, wsLimits, wsListPrice, wsProblem, wsRate, type WsValues } from "@/wavespeed/schema";
import { PIXVERSE_V6_REFERENCE, wsRowMedia } from "@/wavespeed/structured-fields";
import { type AiApi, isVideoMode, type VideoMode } from "@/fal/video";
import { CancelledError, StudioError } from "@/studio/server/errors";
import { probe } from "@/studio/server/media";
import { studioHome } from "@/studio/server/settings";
import { findTool, reason, run } from "@/studio/server/tools";
import { refusalFor } from "@/owngpu/refusal";

export type Kind = "video" | "image" | "audio";

/** A model as the Generate tab lists it: its shapes, lengths, qualities, pictures and price. */
export interface CloudModel {
	id: string;
	kind: Kind;
	title: string;
	maker: string;
	usd: number;
	limits: {
		max_prompt_characters: number;
		max_reference_images: number;
		supported_aspect_ratios: string[];
		supported_durations_seconds?: number[];
		supported_qualities?: string[];
	};
	needsImage?: boolean;
	/** The model a feature starts on (the list is cheapest first, so it is not the first row). */
	default?: boolean;
	/** The API the model runs on: a job goes there. */
	api: AiApi;
	/** Video: the mode and the model's family (the same model in other modes). */
	mode?: VideoMode;
	family?: string;
	/** The model's schema inputs, billing unit and descriptive marks. */
	fields?: WsField[];
	unit?: "second" | "run";
	spicy?: boolean;
	note?: string;
}

type Balances = { wavespeed: number | null; kie: number | null };
const EMPTY_BALANCES: Balances = { wavespeed: null, kie: null };

export async function status(backend = generationBackend(), checkConnection = true) {
	await keysReady();
	if (backend === "wavespeed") {
		const view = { configured: hasWavespeedKey(), name: "WaveSpeed", backend, account: wavespeedAccountMark(), balances: EMPTY_BALANCES };
		if (!view.configured) return { ...view, connected: false, problem: "missing", error: "Connect WaveSpeed first: Settings → Services." };
		if (!checkConnection) return { ...view, connected: false };
		const account = await checkWavespeedKey(undefined, AbortSignal.timeout(10_000));
		if (account.ok) return { ...view, connected: true, balance: account.balance, balances: { ...EMPTY_BALANCES, wavespeed: account.balance } };
		const rejected = account.status === 401 || account.status === 403;
		return { ...view, connected: false, problem: rejected ? "auth" : "offline", error: rejected ? "WaveSpeed rejected the saved key. Check it in Settings." : "WaveSpeed is temporarily unavailable. Your key is saved." };
	}
	const connection = modalConnection();
	const account = modalPairingMark(connection);
	const view = { configured: !!connection || hasModalConnection(), name: "Modal", backend, account, balances: EMPTY_BALANCES };
	if (!view.configured) return { ...view, connected: false, problem: "missing", error: "Connect Modal first: Settings → Services." };
	if (!connection) return { ...view, connected: false, problem: "deploy", error: "Your Modal tokens are saved. Finish setup in Settings." };
	void scheduleModalSpendRecovery(connection);
	if (!checkConnection) return { ...view, connected: false };
	const problem = await probeModalConnection(connection);
	if (!problem) return { ...view, connected: true };
	return { ...view, connected: false, problem, error: problem === "auth" ? "Modal rejected this connection. Check it in Settings." : "Modal is temporarily unavailable. Your tokens are saved." };
}

/** A Modal model as the lists show it: its local unit estimate and schema inputs. */
function modelView(m: WsGenModel): CloudModel {
	return {
		id: m.id,
		kind: m.kind,
		api: m.api,
		title: m.title,
		maker: m.maker,
		usd: wsRate(m),
		...(m.mode ? { mode: m.mode } : {}),
		needsImage: m.kind === "image" && m.fields.some((f) => f.media === "image" && f.required),
		limits: wsLimits(m),
		fields: m.fields,
		unit: m.unit,
		...(m.spicy ? { spicy: true } : {}),
		...(m.note ? { note: m.note } : {}),
	};
}

/**
 * The model a request names, for its mode — the one resolver of generate and price_plan (B4/A20/C9: 38 of 106 of Claude's
 * videos named a text model with mode image and silently got the mode's default instead). The id itself when it does this
 * mode. A model from another mode or an unsupported mode is refused with the available Modal ids,
 * before anything is uploaded or paid.
 */
export function resolveVideoModel(id: string, mode: VideoMode, backend = generationBackend()): { id: string; note?: string } | { error: string } {
	const catalog = generationCatalog(backend);
	const model = catalog.find((entry) => entry.id === id);
	const others = () => catalog.filter((entry) => entry.kind === "video" && entry.mode === mode).slice(0, 24).map((m) => m.id).join(", ") || "none";
	if (!model || model.kind !== "video") return { error: `There is no video model «${id}». Models for ${mode}: ${others()}` };
	if (model.mode === mode) return { id: model.id };
	return { error: `${model.title} [${model.id}] is a ${model.mode} model, not a ${mode} one. Models for ${mode}: ${others()}` };
}

/** One Modal list per kind and video mode, cheapest first. `only` remains accepted for older canvas callers. */
export async function models(kind: Kind, mode?: string, q?: string, only?: string, force = false): Promise<{ models: CloudModel[]; service?: GenerationBackend; catalog?: ReturnType<typeof generationCatalogInfo> }> {
	if (kind === "audio") return { models: [] };
	const backend = only === "modal" || only === "wavespeed" ? only : generationBackend();
	await loadGenerationCatalog(backend, force);
	const job = kind === "video" ? "video" : "image";
	const chosen = genDefault(job, backend);
	const m: VideoMode = isVideoMode(mode) ? mode : "text";
	const priced = (v: CloudModel) => (v.usd > 0 ? v.usd : Number.POSITIVE_INFINITY);
	const words = (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	const all = generationCatalog(backend).filter((entry) => entry.kind === kind && (kind !== "video" || mode === "all" || entry.mode === m))
		.map(modelView)
		.filter((v) => !words.length || words.every((w) => `${v.id} ${v.title} ${v.maker}`.toLowerCase().includes(w)))
		.sort((a, b) => priced(a) - priced(b));
	const defaults = new Map<VideoMode | undefined, string>();
	for (const row of all) {
		const previous = defaults.get(row.mode);
		if (!previous || row.id === chosen || (kind === "image" && !row.needsImage && all.find((model) => model.id === previous)?.needsImage && previous !== chosen)) defaults.set(row.mode, row.id);
	}
	return { models: all.map((v) => (v.id === defaults.get(v.mode) ? { ...v, default: true } : v)), service: backend, catalog: generationCatalogInfo(backend) };
}

export interface GenerateInput {
	kind: Kind;
	backend?: GenerationBackend;
	prompt: string;
	model: string;
	aspect_ratio?: string;
	duration_seconds?: number;
	quality?: string;
	/** Pictures (uploadReference ids): a video starts from the first one; an image model follows them. */
	image_asset_ids?: string[];
	reference_asset_ids?: string[];
	video_asset_ids?: string[];
	audio_asset_ids?: string[];
	reference_count?: number;
	/** Video: the mode (absent: text, or image when a start picture is given — the agent's way). */
	mode?: VideoMode;
	/** The last frame (first + last frame). */
	end_image_asset_ids?: string[];
	generate_audio?: boolean;
	seed?: number;
	negative_prompt?: string;
	character_orientation?: "image" | "video";
	keep_sound?: boolean;
	/** For a price before the clip / sound is uploaded: its seconds. */
	reference_video_duration_seconds?: number;
	reference_audio_duration_seconds?: number;
	/** Modal schema settings, keyed by the model's own field names. */
	fields?: Record<string, unknown>;
	/** Modal schema file inputs: uploadReference ids, keyed by field name. */
	media?: Record<string, string[]>;
	/** For a price before anything is uploaded: how many files each of those inputs will get. */
	media_counts?: Record<string, number>;
	/** Kept for callers; estimates are always local and never trigger a paid/live quote. */
	live?: boolean;
	/** Legacy planning fields, accepted without changing the Modal request. */
	plan_count?: number;
	plan_warm?: boolean;
	/** Legacy canvas routing value. Only backend can pin the provider. */
	service?: string;
}

/**
 * A Modal model's request: Gaziyav's own words (Claude's call) put into the model's inputs by what each is for, then
 * what its form set under the schema's own names. `have`: how many files each file input gets.
 */
function wsRequest(m: WsGenModel, g: GenerateInput): { values: WsValues; media: Record<string, string[]>; have: Record<string, number> } {
	const generic = wsFromGeneric(m, g);
	const values: WsValues = { ...wsDefaults(m), ...generic.values, ...(g.fields && typeof g.fields === "object" ? g.fields : {}) };
	const media: Record<string, string[]> = { ...generic.media };
	const nested = new Set<string>();
	for (const field of m.fields) {
		const rows = values[field.name];
		if (!field.rows || !Array.isArray(rows)) continue;
		const members = field.rows.members.filter(member => member.type === "image");
		for (let index = 0; index < Math.min(rows.length, field.rows.max); index++) {
			for (const member of members) nested.add(wsRowMedia(field.name, index, member.name));
		}
	}
	const checkSlot = (name: string) => {
		if (name.includes(".") && !nested.has(name)) throw new StudioError("A reference no longer matches a row. Pick the file again.");
	};
	for (const [name, ids] of Object.entries(g.media ?? {})) {
		checkSlot(name);
		if (Array.isArray(ids)) media[name] = ids.filter((x): x is string => typeof x === "string" && !!x);
	}
	const have: Record<string, number> = Object.fromEntries(Object.entries(media).map(([k, v]) => [k, v.length]));
	const planned = (name: string | undefined, n: number) => {
		if (name && !have[name] && n > 0) have[name] = n;
	};
	for (const [name, n] of Object.entries(g.media_counts ?? {})) {
		checkSlot(name);
		planned(name, Math.max(0, Math.round(Number(n) || 0)));
	}
	// a plan priced before anything is uploaded (price_plan): the counts and lengths it names
	const count = Math.max(0, Math.round(Number(g.reference_count) || 0));
	const of = (...roles: string[]) => m.fields.find((f) => roles.includes(f.role))?.name;
	if (count) {
		planned(of("image"), 1);
		planned(of("images"), count);
	}
	if (g.reference_video_duration_seconds !== undefined) planned(of("video", "videos"), 1);
	if (g.reference_audio_duration_seconds !== undefined) planned(of("audio", "audios"), 1);
	if (m.id === PIXVERSE_V6_REFERENCE && have.videos > 0) values.duration = 0;
	return { values, media, have };
}

const say = (p: { text: string; vars?: Record<string, string | number> }) => p.text.replace(/\{(\w+)\}/g, (all, k: string) => String(p.vars?.[k] ?? all));

/** Seconds of reference media used by the local estimate. */
function wsMediaSeconds(g: GenerateInput, media: Record<string, string[]>): number | undefined {
	const known = Object.values(media).flat().map((id) => findReference(id)?.seconds).find((s) => typeof s === "number" && s > 0);
	return known ?? g.reference_video_duration_seconds ?? g.reference_audio_duration_seconds;
}

/** The one narrow content refusal shared by every generation provider. */
function refuse(g: GenerateInput) {
	const line = refusalFor({ prompt: g.prompt, fields: g.fields });
	if (line) throw new StudioError(line, { plain: true });
}

const inputBackend = (input: GenerateInput) => input.backend ?? generationBackend();
const inputModel = (input: GenerateInput) => generationCatalog(inputBackend(input)).find((entry) => entry.id === input.model);

export async function check(g: GenerateInput): Promise<void> {
	refuse(g);
	if (g.kind === "audio") throw new StudioError("Music generation isn't part of this app.");
	if (g.backend !== undefined && g.backend !== "modal" && g.backend !== "wavespeed") throw new StudioError("Unknown generation service.");
	const backend = inputBackend(g);
	await loadGenerationCatalog(backend);
	const model = inputModel(g);
	if (!model || model.kind !== g.kind) throw new StudioError(`There is no ${g.kind} model «${g.model}». Pick one from the list.`);
	if (g.kind === "video" && g.mode && model.mode !== g.mode) {
		const resolved = resolveVideoModel(g.model, g.mode, backend);
		if ("error" in resolved) throw new StudioError(resolved.error);
	}
	const request = wsRequest(model, g);
	const problem = wsProblem(model, request.values, request.have);
	if (problem) throw new StudioError(say(problem));
}

const first = (ids?: string[]) => (ids?.length ? ids[0] : undefined);

/** How an input id becomes the handle the running provider reads, or a stable content id for dedupe. */
type LinkOf = (id: string) => Promise<string | undefined>;

/** A local Modal estimate before anything is spent. The job card replaces it with Modal's measured cost on completion. */
export async function estimate(g: GenerateInput, expectedAccount?: string, requireReservation = false): Promise<{ cost: number; exact: boolean }> {
	refuse(g);
	await check(g);
	const model = inputModel(g);
	if (!model) throw new StudioError(`There is no ${g.kind} model «${g.model}». Pick one from the list.`);
	const request = wsRequest(model, g);
	const seconds = wsMediaSeconds(g, request.media);
	const list = wsListPrice(model, request.values, seconds);
	if (g.live === false && !requireReservation) return { cost: list, exact: false };
	if (model.api !== "wavespeed") {
		const planned = await buildRequest(g, hashLink);
		if (requireReservation) {
			const reserve = await quoteModalReservation(planned.endpoint, planned.task, planned.input, seconds);
			if (reserve.account !== expectedAccount) throw new StudioError("The generation account changed. Check the variant price again.");
			return { cost: reserve.usd, exact: false };
		}
		const live = await quoteModal(planned.endpoint, planned.input, planned.task, seconds);
		return { cost: live ?? list, exact: false };
	}
	const complete = Object.entries(request.have).every(([name, count]) =>
		(!name.includes(".") && !model.fields.some(field => field.name === name && field.media)) || count <= (request.media[name]?.length ?? 0));
	const input = complete
		? (await buildRequest(g, (id) => refUrl(id, provider("wavespeed"), expectedAccount))).input
		: wsInput(model, request.values);
	const quote = await generationQuote(model.id, input, expectedAccount);
	if (quote === null && (complete || !(list > 0))) throw new StudioError("WaveSpeed could not quote this generation. Try again before submitting.");
	return { cost: quote ?? list, exact: quote !== null && complete };
}

// ───────────────────────── jobs ─────────────────────────

const resultsDir = () => path.join(studioHome(), "ai-results");

export interface JobView {
	id: string;
	backend?: GenerationBackend;
	kind: Kind;
	model: string;
	state: "queued" | "running" | "succeeded" | "failed";
	progress: number;
	cost: number;
	chargedUsd?: number;
	chargePending?: boolean;
	error: string | null;
	canResume?: boolean;
	terminal?: boolean;
	files: { path: string; name: string; kind: Kind }[];
	note?: string | null;
	/** The provider's current queue, model-loading or generation stage. */
	stage?: string;
}

const jobs: Map<string, { view: JobView; abort: AbortController }> = ((globalThis as Record<string, unknown>).__gaziyavGenJobs as Map<string, { view: JobView; abort: AbortController }>) ?? new Map();
(globalThis as Record<string, unknown>).__gaziyavGenJobs = jobs;

/**
 * A reference: its file here (prepared once: a piece cut out, a sound made an MP3), its link on each API a job sent it to
 * (the model's own), and where it came from (a sound can be made again from it). `format`: what its bytes really are.
 */
type Ref = { file: string; urls: Record<string, string>; kind: Kind; seconds?: number; at: number; source?: string; cut?: { from: number; length: number }; format?: Sniffed };
const refs_: Map<string, Ref> = ((globalThis as Record<string, unknown>).__gaziyavGenRefs as Map<string, Ref>) ?? new Map();
(globalThis as Record<string, unknown>).__gaziyavGenRefs = refs_;

const refsDir = () => path.join(resultsDir(), "refs");

function findReference(id: string): Ref | undefined {
	const cached = refs_.get(id);
	if (cached || !/^[a-f0-9]{20}$/.test(id)) return cached;
	try {
		const saved = JSON.parse(fs.readFileSync(path.join(refsDir(), `${id}.json`), "utf8")) as Ref;
		if (!fs.existsSync(saved.file)) return undefined;
		const restored = { ...saved, urls: {} };
		refs_.set(id, restored);
		return restored;
	} catch {
		return undefined;
	}
}

function keepReference(id: string, ref: Ref): void {
	refs_.set(id, ref);
	try {
		fs.writeFileSync(path.join(refsDir(), `${id}.json`), JSON.stringify({ ...ref, urls: {} }), { mode: 0o600 });
	} catch {
		// The live reference remains usable for the current job.
	}
}

const uploadingRefs = new Map<string, Promise<string>>();

/** Reuse a reference within its provider and account, including concurrent quotes of the same file. */
async function refUrl(id: string, api: Provider, expectedAccount?: string): Promise<string | undefined> {
	const hit = findReference(id);
	if (!hit) return undefined;
	const account = api.id === "wavespeed" ? wavespeedAccountMark() : modalAccountMark();
	if (expectedAccount && account !== expectedAccount) throw new StudioError(`The ${api.label} account changed. Check the price before submitting.`);
	const scope = `${api.id}:${account}`;
	const cached = hit.urls[scope];
	if (cached) return cached;
	const key = JSON.stringify([scope, id]);
	const existing = uploadingRefs.get(key);
	if (existing) return existing;
	const upload = api.id === "wavespeed" ? uploadToWavespeed(hit.file, undefined, account ?? undefined) : uploadToModal(hit.file, undefined, account ?? undefined);
	const pending = upload.then((url) => {
		hit.urls[scope] = url;
		return url;
	}).finally(() => uploadingRefs.delete(key));
	uploadingRefs.set(key, pending);
	return pending;
}

/** A reference by its content hash, for naming a job before anything is uploaded (jobKey maps each link to the same). */
const hashLink: LinkOf = async (id) => (/^[a-f0-9]{20}$/.test(id) ? `asset:${id}` : undefined);

/**
 * What names a paid job for a Retry or a second press (the APIs' `resumeKey`): the request with every upload link
 * replaced by the content hash of the file behind it. A link is new on every upload (and after a restart every reference
 * is sent again), the hash is the same for the same picture: so the same press after a relaunch comes back to the job
 * that was already paid for instead of starting a second one. Without links it is the very hash the APIs make themselves;
 * the request that goes out is not changed by it.
 */
export function jobKey(endpoint: string, input: Record<string, unknown>, assetOfLink: Map<string, string>): string {
	const stable = JSON.stringify(input, (_k, value: unknown) => {
		if (typeof value === "string" && assetOfLink.has(value)) return `asset:${assetOfLink.get(value)}`;
		if (value && typeof value === "object" && !Array.isArray(value)) {
			return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
		}
		return value;
	});
	return crypto.createHash("sha1").update(`${endpoint}\n${stable}`).digest("hex");
}

/** What was dispatched, accepted and saved, kept beside its files across relaunches. */
type SavedFile = { filename: string; name: string; kind: Kind };
type JobMeta = {
	kind: Kind; model: string; api: AiApi; task: "image" | "video"; cost: number; spent: boolean;
	account?: string; note?: string | null; job?: string; at?: number; state?: "pending" | "succeeded" | "failed";
	files?: SavedFile[]; error?: string; take?: string; rejected?: boolean; canResume?: boolean; terminal?: boolean;
};
const metaFile = (jobId: string) => path.join(resultsDir(), `${jobId}.json`);
const scopedJob = /^gen-v2-[a-f0-9]{32}$/;
function writeGenerationJson(dest: string, data: object) {
	const folder = path.dirname(dest);
	fs.mkdirSync(folder, { recursive: true });
	const temp = `${dest}.${crypto.randomUUID()}.part`;
	try {
		const fd = fs.openSync(temp, "wx", 0o600);
		try { fs.writeFileSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
		fs.renameSync(temp, dest);
		const dir = fs.openSync(folder, "r");
		try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
	} finally {
		fs.rmSync(temp, { force: true });
	}
}
function writeMeta(jobId: string, meta: JobMeta) {
	writeGenerationJson(metaFile(jobId), meta);
}
function readMeta(jobId: string, strict = false): JobMeta | null {
	try {
		const j = JSON.parse(fs.readFileSync(metaFile(jobId), "utf8")) as Partial<JobMeta>;
		if (!j || typeof j !== "object" || typeof j.cost !== "number" || (strict && !["pending", "succeeded", "failed"].includes(j.state ?? ""))) throw new Error("Invalid generation record");
		return { ...j, kind: j.kind === "video" ? "video" : "image", model: String(j.model ?? ""), api: j.api === "wavespeed" ? "wavespeed" : "modal", task: j.task === "video" ? "video" : "image", cost: j.cost, spent: !!j.spent };
	} catch (error) {
		if (strict && (error as NodeJS.ErrnoException).code !== "ENOENT") throw new StudioError("Gaziyav could not verify this generation's local record. Check the provider history before starting a new variant.");
		return null;
	}
}

/**
 * A result's name in Media uses the first words of the prompt and the model. Without a prompt it includes the time.
 */
export function resultName(prompt: string, title: string, jobId: string, index: number, ext: string): string {
	const words = String(prompt ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().split(/\s+/).filter(Boolean).slice(0, 5).join(" ").slice(0, 48).trim();
	const at = new Date();
	const when = `${String(at.getHours()).padStart(2, "0")}.${String(at.getMinutes()).padStart(2, "0")}`;
	void jobId;
	return `AI ${words ? `${words} · ${title}` : `${title} · ${when}`}${index ? ` ${index + 1}` : ""}.${ext}`;
}

/** Execution limit for a generation. Modal accounts for queue wait separately. */
export function limitSeconds(task: "image" | "video", mode?: VideoMode): number {
	if (task === "image") return 240;
	return mode === "avatar" || mode === "motion" ? 1200 : 900;
}

/** Claude's paid calls: the same request again within this time is the same result (C2), never a second charge. */
/** A picture refused for a model is not uploaded again for this long. */
export const REFUSED_HOLD_MS = 3 * 3600 * 1000;

/** The request a job sends: built twice, once with each input's hash (its name) and once with the real links. */
type JobRequest = { endpoint: string; input: Record<string, unknown>; title: string; task: "image" | "video"; expect: number; mode?: VideoMode };

async function buildRequest(g: GenerateInput, linkOf: LinkOf): Promise<JobRequest> {
	const model = inputModel(g);
	if (!model || model.kind !== g.kind) throw new StudioError(`There is no ${g.kind} model «${g.model}». Pick one from the list.`);
	const request = wsRequest(model, g);
	const links: Record<string, string[]> = {};
	for (const [name, ids] of Object.entries(request.media)) {
		const what = model.fields.find((f) => f.name === name)?.media;
		links[name] = [];
		for (const id of ids) {
			const link = /^https?:\/\//.test(id) ? id : await linkOf(id);
			if (!link) throw new StudioError(`The ${what === "video" ? "clip" : what === "audio" ? "sound" : "picture"} is no longer known. Pick it again.`);
			links[name].push(link);
		}
	}
	const expect = model.kind === "image" ? 30 : 120;
	return { endpoint: model.id, input: wsInput(model, request.values, links), title: model.title, task: model.kind, expect, mode: model.mode };
}

const identityHash = (parts: (string | null)[]) => crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const accountOf = (backend: GenerationBackend) => backend === "wavespeed" ? wavespeedAccountMark() : modalAccountMark();

/** Older callers sent the scene next to the project. Generation inputs, not placement, determine reuse. */
function projectScope(scope?: string): string {
	if (!scope) return "";
	try {
		const value: unknown = JSON.parse(scope);
		if (Array.isArray(value) && typeof value[0] === "string") return value[0];
	} catch { /* A plain project ID is the current format. */ }
	return scope;
}

/** Earlier histories have the request and project but no provider account identity. */
function hasPreviousGeneration(backend: GenerationBackend, launch: JobRequest, scope: string): boolean {
	try {
		const records = JSON.parse(fs.readFileSync(path.join(resultsDir(), "same.json"), "utf8")) as Record<string, { jobId?: string }>;
		const oldKey = (input: Record<string, unknown>) => crypto.createHash("sha1").update(`${launch.endpoint}\n${JSON.stringify(input)}`).digest("hex");
		const keys = new Set([oldKey(launch.input)]);
		if (backend === "modal" && launch.input.seed !== undefined) keys.add(oldKey({ ...launch.input, seed: String(launch.input.seed) }));
		for (const [stored, previous] of Object.entries(records)) {
			if (!previous || typeof previous.jobId !== "string" || stored.startsWith("wavespeed:") !== (backend === "wavespeed")) continue;
			const key = stored.replace(/^wavespeed:/, "");
			if (!scope && keys.has(key)) return true;
			if (!key.startsWith("[")) continue;
			const [oldScope, request] = JSON.parse(key) as [string, string];
			if (projectScope(oldScope) === scope && keys.has(request)) return true;
		}
	} catch { /* These records are optional for projects created on earlier versions. */ }
	return false;
}

function variantInput(g: GenerateInput, initial: JobRequest, identity: string, take?: string): GenerateInput {
	const field = inputModel(g)?.fields.find((f) => f.role === "seed");
	if (!field || (field.type !== "integer" && field.type !== "number")) return g;
	const existing = initial.input[field.name];
	if (!take && typeof existing === "number") return g;
	const low = Math.max(0, Math.ceil(field.min ?? 0));
	const high = Math.min(0x7fffffff, Math.floor(field.max ?? 0x7fffffff));
	const options = field.options?.filter((value): value is number => typeof value === "number" && value >= low && value <= high);
	const size = options?.length || high - low + 1;
	if (size < 1) return g;
	const index = (salt: string) => Number.parseInt(identityHash([identity, salt]).slice(0, 12), 16) % size;
	const seedAt = (n: number) => options?.length ? options[n] : low + n;
	const base = typeof existing === "number" ? existing : seedAt(index("original"));
	const selected = index(take ?? "original");
	const seed = take && size > 1 && seedAt(selected) === base ? seedAt((selected + 1) % size) : seedAt(selected);
	return { ...g, fields: { ...g.fields, [field.name]: seed } };
}

/** Pictures refused by a model: «<model>|<picture hash>» → when. */
const refused_: Map<string, number> = ((globalThis as Record<string, unknown>).__gaziyavRefusedPictures as Map<string, number>) ?? new Map();
(globalThis as Record<string, unknown>).__gaziyavRefusedPictures = refused_;
const pictureIds = (g: GenerateInput) => [...new Set([...(g.image_asset_ids ?? []), ...(g.end_image_asset_ids ?? []), ...(g.reference_asset_ids ?? [])])];
const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);

/** «Audio format is invalid» and the like: the sound wasn't what its name said (K9). */
const BAD_AUDIO = /audio (format|file)[^.]*(invalid|unsupported|not supported)|invalid audio|unsupported audio|audio[^.]*could not be (read|decoded)/i;

/** Claude's call (`once`): the same request again is the same job. `again`: a new take all the same. */
export async function estimateVariant(input: GenerateInput) {
	const backend = inputBackend(input);
	const account = accountOf(backend);
	if (!account) throw new StudioError("Connect the generation service before checking the variant price.");
	const quote = await estimate(input, account, backend === "modal");
	if (accountOf(backend) !== account) throw new StudioError("The generation account changed. Check the variant price again.");
	return { ...quote, account };
}

export interface ModalGenerationApproval {
	forecast: number;
	maxUsd: number;
	account: string;
}

export class GenerationApprovalRequired extends StudioError {
	constructor(readonly approval: ModalGenerationApproval) {
		super("Confirm the Modal spending limit before generating.");
	}
}

async function modalGenerationApproval(g: GenerateInput, launch: JobRequest, account: string): Promise<ModalGenerationApproval> {
	const model = inputModel(g);
	if (!model || model.api !== "modal") throw new StudioError("The Modal model is unavailable.");
	const request = wsRequest(model, g);
	const durations = [
		...Object.values(request.media).flatMap((ids) => ids.map((id) => findReference(id)?.seconds)),
		g.reference_video_duration_seconds,
		g.reference_audio_duration_seconds,
	].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
	const seconds = durations.length ? Math.max(...durations) : undefined;
	const reservation = await quoteModalReservation(launch.endpoint, launch.task, launch.input, seconds);
	if (reservation.account !== account || accountOf("modal") !== account) {
		throw new StudioError("The Modal workspace changed. Check the price before submitting.");
	}
	if (reservation.forecast === null || reservation.forecast > reservation.usd) {
		throw new StudioError("The generation price is unavailable.");
	}
	return { forecast: reservation.forecast, maxUsd: reservation.usd, account };
}

export interface GenerateOptions {
	dispatchId?: string;
	variantAccount?: string;
	/** The Media form requests confirmation only when a new paid job is necessary. */
	confirmModal?: boolean;
	approvalAccount?: string;
	once?: boolean;
	again?: boolean;
	retry?: boolean;
	resumeOnly?: boolean;
	/** An explicit Canvas Make may start again after the provider confirmed that the last job ended. */
	retryStopped?: boolean;
	scope?: string;
	take?: string;
}

export interface Started {
	jobId: string;
	backend?: GenerationBackend;
	cost: number;
	take?: string;
	/** Claude's same request again: the job that already ran (or runs) it — nothing new was started or charged. */
	same?: { state: "running" | "succeeded"; at: number };
	/** Optional job-card note retained for API compatibility. */
	note?: string;
}

interface GenerationDispatch {
	id: string;
	stop: AbortController;
	receipt?: Started;
	ownedJob?: { id: string; abort: AbortController };
	active: number;
	at: number;
}

// An editor can stop its dispatch before receiving a job number, including when Stop arrives first.
const dispatches = new Map<string, GenerationDispatch>();
const dispatchFile = (id: string) => path.join(resultsDir(), `dispatch-${id}.json`);
function savedDispatch(id: string): Started | "stopped" | undefined {
	try {
		const saved = JSON.parse(fs.readFileSync(dispatchFile(id), "utf8")) as Started | { stopped: true };
		if (saved && "stopped" in saved && saved.stopped === true) return "stopped";
		if (saved && "jobId" in saved && scopedJob.test(saved.jobId)) return saved;
		throw new Error("Invalid dispatch record");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw new StudioError("The previous generation could not be verified. Check the provider's history.");
	}
}

function dispatchFor(id: string): GenerationDispatch {
	const now = Date.now();
	for (const [key, entry] of dispatches) if (!entry.active && now - entry.at > 5 * 60_000) dispatches.delete(key);
	let entry = dispatches.get(id);
	if (!entry) {
		const saved = savedDispatch(id);
		entry = { id, stop: new AbortController(), active: 0, at: now };
		if (saved === "stopped") entry.stop.abort(new CancelledError());
		else entry.receipt = saved;
		dispatches.set(id, entry);
	}
	entry.at = now;
	return entry;
}

export function stopGenerationDispatch(id: string): { receipt?: Started; prevented: boolean } {
	const dispatch = dispatchFor(id);
	dispatch.stop.abort(new CancelledError());
	const owned = dispatch.ownedJob;
	if (owned && jobs.get(owned.id)?.abort === owned.abort) cancelGeneration(owned.id);
	if (dispatch.receipt) return { receipt: dispatch.receipt, prevented: false };
	writeGenerationJson(dispatchFile(id), { stopped: true });
	return { prevented: true };
}

/** Starts or reopens this generation in its project and provider account. Only `again` creates another take. */
export async function generate(asked: GenerateInput, allowed?: number, o: GenerateOptions = {}): Promise<Started> {
	if (!o.dispatchId) return generateRequest(asked, allowed, o);
	const dispatch = dispatchFor(o.dispatchId);
	dispatch.stop.signal.throwIfAborted();
	if (dispatch.receipt) return dispatch.receipt;
	dispatch.active++;
	try {
		const receipt = await generateRequest(asked, allowed, o, dispatch);
		dispatch.receipt = receipt;
		return receipt;
	} finally {
		dispatch.active--;
		dispatch.at = Date.now();
	}
}

async function generateRequest(asked: GenerateInput, allowed: number | undefined, o: GenerateOptions, dispatch?: GenerationDispatch): Promise<Started> {
	dispatch?.stop.signal.throwIfAborted();
	refuse(asked);
	const backend = inputBackend(asked);
	if (backend !== "modal" && backend !== "wavespeed") throw new StudioError("Unknown generation service.");
	const g = { ...asked, backend };
	await loadGenerationCatalog(backend);
	const api = provider(backend);
	if (!api.hasKey()) throw new StudioError(backend === "wavespeed" ? "Connect WaveSpeed first: Settings → Services." : "Connect Modal first: Settings → Services.");
	const account = accountOf(backend);
	if (o.variantAccount !== undefined && allowed === undefined) throw new StudioError("Check the price before generating a new variant.");
	if (o.variantAccount !== undefined && o.variantAccount !== account) throw new StudioError("The variant belongs to a different connection. Restore that connection to continue.");
	if (!account) throw new StudioError(backend === "wavespeed" ? "Connect WaveSpeed first: Settings → Services." : "Connect Modal first: Settings → Services.");
	if (allowed !== undefined && (!Number.isFinite(allowed) || allowed < 0)) throw new StudioError("The approved generation price is invalid.");
	if (o.approvalAccount !== undefined && o.approvalAccount !== account) {
		throw new StudioError(`The ${api.label} account changed. Check the price before submitting.`);
	}
	await check(g);
	const launch = await buildRequest(g, hashLink);
	dispatch?.stop.signal.throwIfAborted();
	const requestKey = jobKey(launch.endpoint, launch.input, new Map());
	const scope = projectScope(o.scope);
	const identity = identityHash([backend, account, scope, requestKey]);
	const variant = o.again && !o.take ? activeVariants.get(identity) : undefined;
	const variantState = variant && jobs.get(variant.jobId)?.view.state;
	if (variant && (variantState === "queued" || variantState === "running")) {
		return { ...variant, same: { state: "running", at: Date.now() } };
	}
	let take = o.take ?? (o.again ? crypto.randomUUID() : undefined);
	let attempt = identityHash([identity, take ?? null]);
	let id = `gen-v2-${attempt.slice(0, 32)}`;
	let prior = readMeta(id, true);
	if (o.retryStopped && !o.retry && !o.resumeOnly && !take) {
		// Keep the replacement's identity stable if the editor loses its receipt or two presses overlap.
		while (prior?.state === "failed" && (prior.terminal || (backend === "modal" && prior.error === "Cancelled" && !prior.canResume))) {
			const next = identityHash(["after-stop", attempt]);
			take = `${next.slice(0, 8)}-${next.slice(8, 12)}-${next.slice(12, 16)}-${next.slice(16, 20)}-${next.slice(20, 32)}`;
			attempt = identityHash([identity, take]);
			id = `gen-v2-${attempt.slice(0, 32)}`;
			prior = readMeta(id, true);
		}
	}
	const key = o.again && !o.take ? `variant:${identity}` : attempt;
	const starting = starting_.get(key);
	if (starting) return { ...(await starting), same: { state: "running", at: Date.now() } };
	const live = jobs.get(id)?.view;
	const view = live ?? (prior ? job(id) : undefined);
	const reusable = view?.state === "succeeded" && view.files.length > 0 && view.files.every((file) => fs.existsSync(file.path));
	const waveCanResume = o.resumeOnly && backend === "wavespeed" ? wavespeedHasAttempt(launch.endpoint, attempt) : undefined;
	if (o.resumeOnly && (o.again || !(prior?.job || waveCanResume))) {
		throw new StudioError(backend === "wavespeed" ? "The previous WaveSpeed job could not be matched. Nothing new was submitted." : "The previous Modal job could not be matched. Nothing new was submitted.");
	}
	if (view && (view.state === "running" || (live && view.state === "queued") || reusable)) {
		return { jobId: id, backend, cost: view.cost, take, same: { state: reusable ? "succeeded" : "running", at: prior?.at ?? Date.now() } };
	}
	if (view?.terminal && o.retry && !o.resumeOnly) throw new StudioError("This generation has ended. Choose New variant to start another generation.");
	if (view?.state === "failed" && prior?.state === "failed" && !o.retry) return { jobId: id, backend, cost: view.cost, take };
	const waveAttempt = waveCanResume ?? (backend === "wavespeed" && wavespeedHasAttempt(launch.endpoint, attempt));
	if (o.retry && !prior && !waveAttempt) throw new StudioError("This generation could not be matched to the current account and project. Retry did not submit a new request.");
	if (!prior && !take && !waveAttempt && hasPreviousGeneration(backend, launch, scope)) {
		throw new StudioError("This request already has a generation from an earlier version. Open it from the results or choose New variant to generate again.");
	}
	if (prior && backend === "wavespeed" && !prior.job && !prior.rejected && !waveAttempt) {
		throw new StudioError("The previous WaveSpeed submission is unconfirmed. Check your WaveSpeed history before starting another generation.");
	}
	if (prior && backend === "modal" && !prior.job && !prior.rejected) {
		throw new StudioError("Modal did not confirm the previous submission. Check the workspace history before starting a new variant.");
	}
	const resuming = !!prior?.job || waveAttempt;
	if (backend === "wavespeed" && !resuming && allowed === undefined) throw new StudioError("Confirm the WaveSpeed quote before submitting.");
	const confirmModal = backend === "modal" && !resuming && o.confirmModal === true;
	if (confirmModal) {
		if (allowed === undefined || o.approvalAccount !== account) {
			throw new GenerationApprovalRequired(await modalGenerationApproval(g, launch, account));
		}
	}
	if (!resuming) for (const id of pictureIds(g)) {
		const at = refused_.get(`${g.model}|${id}`);
		if (at !== undefined && Date.now() - at < REFUSED_HOLD_MS) throw new StudioError(`${api.label}'s content filter refused this picture on ${launch.title} at ${clock(at)}: it isn't sent again (nothing was spent). Use another picture, or another model.`);
	}
	const started = start(variantInput(g, launch, identity, take), {
		id, allowed, take, launch, resuming, attempt, prior, account, confirmModal, dispatch,
		approvedMaxUsd: confirmModal || (backend === "modal" && o.variantAccount) ? allowed : undefined, resumeOnly: o.resumeOnly,
	});
	starting_.set(key, started);
	if (o.again && !o.take) void started.then((v) => activeVariants.set(identity, v), () => {});
	void started.finally(() => starting_.get(key) === started && starting_.delete(key)).catch(() => {});
	return started;
}

/** Claude's calls being started (uploads under way): «key» → the start. */
const starting_ = new Map<string, Promise<Started>>();
const activeVariants = new Map<string, Started>();

type StartOptions = { id: string; allowed?: number; approvedMaxUsd?: number; confirmModal: boolean; take?: string; launch: JobRequest; resuming: boolean; attempt: string; prior: JobMeta | null; account: string; resumeOnly?: boolean; dispatch?: GenerationDispatch };

async function start(g: GenerateInput, o: StartOptions): Promise<Started> {
	const backend = inputBackend(g);
	const api = provider(backend);
	const expectedAccount = o.account;
	let cost = o.prior?.cost ?? o.allowed ?? 0;
	if (backend === "modal" && !o.resuming) {
		if (o.confirmModal) {
			const approval = await modalGenerationApproval(g, o.launch, expectedAccount);
			if (o.approvedMaxUsd === undefined || approval.maxUsd > o.approvedMaxUsd) throw new GenerationApprovalRequired(approval);
			cost = approval.forecast;
		} else {
			cost = (await estimate(g)).cost;
			if (o.approvedMaxUsd === undefined && o.allowed !== undefined && cost > o.allowed + 1e-9) throw new StudioError(`This now costs $${cost.toFixed(3)} (you allowed $${o.allowed.toFixed(3)}). Nothing was spent — ask again.`);
		}
	}
	o.dispatch?.stop.signal.throwIfAborted();
	const job = o.resuming ? o.launch : await buildRequest(g, (id) => refUrl(id, api, expectedAccount));
	if (g.backend === "wavespeed" && !o.resuming) {
		if (!expectedAccount || wavespeedAccountMark() !== expectedAccount) throw new StudioError("The WaveSpeed key changed. Check the price before submitting.");
		const quoted = await generationQuote(job.endpoint, job.input, expectedAccount);
		if (wavespeedAccountMark() !== expectedAccount) throw new StudioError("The WaveSpeed key changed. Check the price before submitting.");
		if (quoted === null) throw new StudioError("WaveSpeed could not quote this generation. Try again before submitting.");
		if (o.allowed !== undefined && quoted > o.allowed + 1e-9) throw new StudioError(`WaveSpeed now quotes $${quoted.toFixed(4)}. The approved price was $${o.allowed.toFixed(4)}. Nothing was submitted.`);
		cost = quoted;
	}
	if (accountOf(backend) !== expectedAccount) throw new StudioError(`The ${api.label} account changed. Check the price before submitting.`);
	o.dispatch?.stop.signal.throwIfAborted();
	const deliveryConnection = backend === "modal" ? modalConnection() : null;
	const { id } = o;
	const view: JobView = { id, backend, kind: g.kind, model: job.title, state: "queued", progress: 0, cost, error: null, files: [] };
	const abort = new AbortController();
	const record: JobMeta = { kind: g.kind, model: job.title, api: api.id, task: job.task, account: o.prior?.account ?? expectedAccount, cost, spent: false, job: o.prior?.job, at: o.prior?.at ?? Date.now(), state: "pending", take: o.take };
	const receipt = { jobId: id, backend, cost, take: o.take };
	// Keep the association before contacting the provider. After a server restart a Stop can still return the receipt.
	if (o.dispatch) writeGenerationJson(dispatchFile(o.dispatch.id), receipt);
	writeMeta(id, record);
	jobs.set(id, { view, abort });
	if (o.dispatch) {
		o.dispatch.receipt = receipt;
		o.dispatch.ownedJob = { id, abort };
	}
	const runOnce = (input: Record<string, unknown>) =>
		api.run(job.endpoint, input, job.task === "video" ? "video" : "image", {
			signal: abort.signal,
			expectSeconds: job.expect,
			timeoutSeconds: limitSeconds(job.task, job.mode),
			resumeKey: o.attempt,
			expectedAccount: record.account ?? expectedAccount,
			approvedMaxUsd: o.approvedMaxUsd,
			separateAttempt: true,
			resumeJobId: o.prior?.job,
			resumeOnly: o.resumeOnly || (backend === "wavespeed" && o.resuming),
			onSubmitted: ({ requestId, account }) => {
				record.job = requestId;
				if (account) record.account = account;
				try { writeMeta(id, record); } catch { /* Keep following the accepted job if local storage is temporarily unavailable. */ }
			},
			onStatus: (text) => {
				view.stage = text;
				view.state = modelPreparationStage(text) || /queue|prepar|load/i.test(text) ? "queued" : "running";
			},
			onProgress: (progress) => {
				view.state = "running";
				view.progress = Math.min(99, Math.round(progress * 100));
			},
		});
	void (async () => {
		try {
			let r: Awaited<ReturnType<typeof runOnce>>;
			try {
				r = await runOnce(job.input);
			} catch (error) {
				// A validation refusal can be repaired before any job exists. Never buy a replacement for an accepted ID.
				const sound = first(g.audio_asset_ids) ?? Object.values(g.media ?? {}).flat().find((ref) => refs_.get(ref)?.kind === "audio");
				if (backend !== "modal" || record.job || !(error instanceof StudioError) || !sound || (error as { status?: number }).status !== 422 || !BAD_AUDIO.test(error.message) || !(await reencodeSound(sound))) throw error;
				r = await runOnce((await buildRequest(g, (ref) => refUrl(ref, api, expectedAccount))).input);
			}
			record.job = r.job ?? record.job;
			record.account = r.account ?? record.account;
			view.state = "running";
			view.progress = 99;
			view.stage = "Saving the result to this Mac…";
			const urls = [...new Set((job.task === "video" ? [r.video?.url, ...(r.images ?? []).map((x) => x.url)] : [...(r.images ?? []).map((x) => x.url), r.image?.url]).filter(Boolean))];
			fs.mkdirSync(resultsDir(), { recursive: true });
			const files: SavedFile[] = [];
			for (const [i, url] of urls.entries()) {
				const ext = (String(url).split("?")[0].match(/\.(mp4|mov|webm|png|jpe?g|webp)$/i)?.[1] ?? (job.task === "video" ? "mp4" : "png")).toLowerCase();
				const filename = `${id}-${i}.${ext}`;
				const dest = path.join(resultsDir(), filename);
				if (deliveryConnection) await fetchModalResult(url, dest, undefined, deliveryConnection);
				else await api.save(url, dest);
				files.push({ filename, name: resultName(g.prompt, job.title, id, i, ext), kind: g.kind });
			}
			if (!files.length) throw new StudioError(`${api.label} finished without a file. Press Retry.`);
			// Prefer Modal's measured cost over the local estimate.
			view.cost = r.usd ?? view.cost;
			const completed: JobMeta = { ...record, state: "succeeded", files, cost: view.cost, note: view.note };
			writeMeta(id, completed);
			// The job's id goes with the spend: the same generation handed back again is counted once.
			try {
				api.spend(job.task, view.cost, record.job, record.account);
				writeMeta(id, { ...completed, spent: true });
			} catch { /* A restart can safely reconcile this receipt again. */ }
			view.files = savedFiles(id, files);
			view.state = "succeeded";
			view.progress = 100;
			view.stage = undefined;
		} catch (error) {
			view.state = "failed";
			view.stage = undefined;
			view.error = error instanceof CancelledError ? "Cancelled" : (error as Error).message;
			if (backend === "modal" && record.job) view.chargedUsd = modalJobSpend(record.job);
			const status = (error as { status?: number }).status;
			const rejected = !record.job && ((typeof status === "number" && [400, 401, 402, 403, 404, 413, 415, 422, 429].includes(status)) || (error instanceof StudioError && error.key === "modal.approval_exceeded"));
			const terminal = error instanceof WaveSpeedTerminalError || error instanceof ModalTerminalError || error instanceof CancelledError;
			view.terminal = terminal;
			view.canResume = !terminal && (backend === "wavespeed" ? !rejected : !!record.job);
			try { writeMeta(id, { ...record, state: "failed", error: view.error, rejected, canResume: view.canResume, terminal }); } catch { /* The original pending record still stops a second dispatch. */ }
			// A picture the filter refused on this model: not sent to it again for 3 hours (C13).
			const field = (error as { refused?: unknown }).refused;
			if (typeof field === "string" && /image|frame|photo|picture/i.test(field)) for (const pic of pictureIds(g)) refused_.set(`${g.model}|${pic}`, Date.now());
		}
	})();
	return receipt;
}

function savedFiles(id: string, files: SavedFile[]): JobView["files"] {
	return files.flatMap((entry) => {
		if (!entry || typeof entry !== "object") return [];
		const { filename, name, kind } = entry;
		if (typeof filename !== "string" || !filename.startsWith(`${id}-`) || filename !== path.basename(filename)) return [];
		const file = path.join(resultsDir(), filename);
		return fs.existsSync(file) ? [{ path: file, name, kind }] : [];
	});
}

export function job(jobId: string): JobView {
	const hit = jobs.get(jobId)?.view;
	if (hit) return hit;
	if (scopedJob.test(jobId)) {
		const meta = readMeta(jobId, true);
		if (meta) {
			const files = Array.isArray(meta.files) ? savedFiles(jobId, meta.files) : [];
			const done = meta.state === "succeeded" && files.length > 0 && files.length === meta.files?.length;
			if (done && !meta.spent) {
				try {
					provider(meta.api).spend(meta.task, meta.cost, meta.job, meta.account);
					writeMeta(jobId, { ...meta, spent: true });
				} catch { /* A later read can reconcile the receipt for this same provider ID. */ }
			}
			const terminal = !done && (meta.terminal === true || meta.error === "Cancelled");
			const canResume = !done && !terminal && (meta.api === "wavespeed" ? !meta.rejected : !!meta.job && (meta.state !== "failed" || meta.canResume === true));
			return { id: jobId, backend: meta.api === "wavespeed" ? "wavespeed" : "modal", kind: meta.kind, model: meta.model, state: done ? "succeeded" : "failed", progress: done ? 100 : 0, cost: meta.cost, files: done ? files : [], error: done ? null : meta.error ?? (meta.state === "succeeded" ? "The saved generation is missing. Retry fetches the same job." : "This generation was interrupted. Press Retry to check the same job."), note: meta.note, canResume, terminal };
		}
	}
	// After a relaunch: the files on disk are the result, the note beside them says the model and the price (and the
	// price is counted in «Spent» now when the old process did not get to it).
	try {
		const files = fs
			.readdirSync(resultsDir())
			.filter((n) => n.startsWith(`${jobId}-`) && !n.endsWith(".part"))
			.map((n) => ({ path: path.join(resultsDir(), n), name: n, kind: (/\.(mp4|mov|webm)$/i.test(n) ? "video" : "image") as Kind }));
		if (files.length) {
			const meta = /^[\w-]{4,100}$/.test(jobId) ? readMeta(jobId) : null;
			if (meta && !meta.spent) {
				provider(meta.api).spend(meta.task, meta.cost, meta.job, meta.account);
				writeMeta(jobId, { ...meta, spent: true });
			}
			return { id: jobId, backend: meta?.api === "wavespeed" ? "wavespeed" : "modal", kind: meta?.kind ?? files[0].kind, model: meta?.model ?? "", state: "succeeded", progress: 100, cost: meta?.cost ?? 0, error: null, files, note: meta?.note ?? null };
		}
	} catch {}
	return { id: jobId, kind: "image", model: "", state: "failed", progress: 0, cost: 0, error: "This generation is no longer known (the app was restarted while it ran).", files: [] };
}

export function generationJobStatus(jobId: string): JobView {
	const view = job(jobId);
	if (view.state !== "failed" || !/^[\w-]{4,100}$/.test(jobId)) return view;
	const meta = readMeta(jobId);
	if (!meta || meta.api !== "modal" || typeof meta.job !== "string" || !modalSpendJobId.test(meta.job)) return view;
	const chargedUsd = modalJobSpend(meta.job);
	if (chargedUsd !== undefined) return { ...view, chargedUsd };
	const connection = modalConnection();
	if (meta.spent || !connection || !modalSpendReceiptsAvailable(connection)) return view;
	void readModalJobSpend(meta.job, connection).catch(() => {});
	return { ...view, chargePending: true };
}

export function cancelGeneration(jobId: string) {
	const record = jobs.get(jobId);
	if (!record || record.view.state === "failed" || record.view.state === "succeeded") return;
	record.view.stage = record.view.backend === "wavespeed" ? "Stopping local wait…" : "Requesting cancellation…";
	record.abort.abort();
}

export function resultFile(jobId: string, index: number): string {
	const f = jobs.get(jobId)?.view.files[index]?.path;
	if (f && fs.existsSync(f)) return f;
	if (scopedJob.test(jobId)) {
		const restored = job(jobId).files[index]?.path;
		if (restored) return restored;
		throw new StudioError("That result is no longer on this Mac.");
	}
	if (/^[\w-]{4,100}$/.test(jobId) && Number.isInteger(index) && index >= 0) {
		try {
			const hit = fs.readdirSync(resultsDir()).find((name) => name.startsWith(`${jobId}-${index}.`) && !name.endsWith(".part"));
			if (hit) return path.join(resultsDir(), hit);
		} catch {}
	}
	throw new StudioError("That result is no longer on this Mac.");
}

const UPLOAD_LIMIT: Record<Kind, number> = { image: 30e6, video: 1e9, audio: 200e6 };

async function ffmpeg(args: string[], what: string) {
	const r = await run(findTool("ffmpeg"), ["-y", "-hide_banner", "-loglevel", "error", ...args], { timeout: 900 });
	if (r.status !== 0) throw new StudioError(`${what}: ${reason(r)}`);
}

/** What a file's bytes are, by their first ones — never by the type or the name, which can be wrong. */
export type Sniffed = "mp4" | "mp3" | "wav" | "aac" | "ogg" | "flac" | "webm" | "png" | "jpg" | "webp" | "gif" | "unknown";

/**
 * The container by its magic bytes (K9, 10.11 12:00: MP4 exports of song pieces, loaded back from the app's storage
 * without a type after a restart, were taken for MP3 by the type the page guessed, sent unconverted as «-in.mp3», and
 * Kling Avatar answered «Audio format is invalid» five times).
 */
export function sniff(head: Uint8Array): Sniffed {
	const at = (i: number, s: string) => head.length >= i + s.length && [...s].every((c, k) => head[i + k] === c.charCodeAt(0));
	if (at(4, "ftyp") || at(4, "moov") || at(4, "mdat") || at(4, "wide") || at(4, "free")) return "mp4";
	if (at(0, "ID3")) return "mp3";
	if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpg";
	// an MPEG audio frame: 11 sync bits; layer bits 00 are AAC's ADTS, anything else MPEG audio (MP3)
	if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return ((head[1] >> 1) & 3) === 0 ? "aac" : "mp3";
	if (at(0, "RIFF") && at(8, "WAVE")) return "wav";
	if (at(0, "RIFF") && at(8, "WEBP")) return "webp";
	if (at(0, "OggS")) return "ogg";
	if (at(0, "fLaC")) return "flac";
	if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm";
	if (head[0] === 0x89 && at(1, "PNG")) return "png";
	if (at(0, "GIF8")) return "gif";
	return "unknown";
}

function headOf(input: Buffer | string): Uint8Array {
	if (Buffer.isBuffer(input)) return input.subarray(0, 16);
	const fd = fs.openSync(input, "r");
	try {
		const head = Buffer.alloc(16);
		const n = fs.readSync(fd, head, 0, 16, 0);
		return head.subarray(0, n);
	} finally {
		fs.closeSync(fd);
	}
}

const EXT: Record<Sniffed, string> = { mp4: ".mp4", mp3: ".mp3", wav: ".wav", aac: ".aac", ogg: ".ogg", flac: ".flac", webm: ".webm", png: ".png", jpg: ".jpg", webp: ".webp", gif: ".gif", unknown: "" };

/** A sound as an MP3 the avatar models read (a clip's own sound, any other container, a piece of either). */
async function toMp3(source: string, cut: { from: number; length: number } | undefined, out: string) {
	const info = await probe(source).catch(() => null);
	if (info && !info.hasAudio) throw new StudioError("This clip has no sound. Pick a sound or a clip with a voice.");
	const range = cut ? ["-ss", cut.from.toFixed(3), "-i", source, "-t", cut.length.toFixed(3)] : ["-i", source];
	await ffmpeg([...range, "-vn", "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "192k", out], "The sound couldn't be prepared");
}

/** A provider said the sound was not a sound it reads: the reference is made a real MP3 from its source (once), its links dropped. */
async function reencodeSound(id: string): Promise<boolean> {
	const ref = refs_.get(id);
	if (!ref || ref.kind !== "audio" || !ref.source || !fs.existsSync(ref.source) || /\.again\.mp3$/.test(ref.file)) return false;
	const out = path.join(path.dirname(ref.file), `${id}.again.mp3`);
	// (a source that can't be made an MP3 leaves the provider's own words as the error)
	if (!(await toMp3(ref.source, ref.cut, out).then(() => true, () => false))) return false;
	Object.assign(ref, { file: out, urls: {}, format: "mp3" as Sniffed });
	return true;
}

/**
 * A picture, clip or sound from the project, prepared on this Mac now; its id is used in generate(), which uploads it
 * to Modal when the job starts. A clip is sent as MP4 (the timeline's piece of
 * it when `trim` is given), a sound as MP3 or WAV (from a sound file, a clip's own sound, or a piece of either) — decided
 * by what the bytes are, not by the type the page sent (a file loaded back from the app's storage has none).
 */
export async function uploadReference(kind: Kind, contentType: string, input: Buffer | { file: string }, trim?: { from: number; length: number }): Promise<{ assetId: string; seconds?: number }> {
	// `{ file }`: a clip or sound that is already on this Mac (the app's streaming upload, studio/client/api.ts): only the
	// piece asked for is cut out and sent, however big the file it sits in (a one-hour source of 1.5 GB used to be refused
	// whole, and a smaller one was read into memory whole). A `Buffer`: the body of the request, small by its limit.
	const stored = Buffer.isBuffer(input) ? null : input.file;
	const bytes = Buffer.isBuffer(input) ? input : null;
	const size = bytes ? bytes.length : fs.statSync(stored as string).size;
	const piece = !!trim && Number.isFinite(trim.from) && Number.isFinite(trim.length) && trim.length > 0;
	if (size > UPLOAD_LIMIT[kind] && (bytes || !piece)) throw new StudioError(kind === "image" ? "The reference picture is too big (30 MB at most)." : bytes ? "This file is too big to send. Trim it on the timeline and pick the selected clip." : "This file is too big to send whole. Mark a shorter piece on the timeline and pick the selected clip.");
	const dir = refsDir();
	fs.mkdirSync(dir, { recursive: true });
	const cut = trim && Number.isFinite(trim.from) && Number.isFinite(trim.length) && trim.length > 0 ? { from: Math.max(0, trim.from), length: trim.length } : undefined;
	const real = sniff(headOf(bytes ?? (stored as string)));
	const hasher = crypto.createHash("sha1");
	// (a stored file is named by where it is and when it was written: hashing a 1.5 GB source for every piece would cost seconds)
	if (bytes) hasher.update(bytes);
	else hasher.update(`${stored}|${size}|${fs.statSync(stored as string).mtimeMs}`);
	// What the bytes are is part of the name: a ref made while the type was wrong is never handed back for the right one.
	const hash = hasher.update(`${kind}:${cut ? `${cut.from.toFixed(3)}+${cut.length.toFixed(3)}` : ""}:${real}`).digest("hex").slice(0, 20);
	const known = findReference(hash);
	if (known && Date.now() - known.at < 3 * 3600 * 1000 && fs.existsSync(known.file)) return { assetId: hash, seconds: known.seconds };
	if (kind === "image") {
		const ext = EXT[real] && real !== "mp4" ? EXT[real] : contentType.includes("png") ? ".png" : contentType.includes("webp") ? ".webp" : ".jpg";
		const file = path.join(dir, `${hash}${ext}`);
		if (!fs.existsSync(file)) {
			if (bytes) fs.writeFileSync(file, bytes);
			else fs.copyFileSync(stored as string, file);
		}
		keepReference(hash, { file, urls: {}, kind, at: Date.now(), format: real });
		return { assetId: hash };
	}
	const type = contentType.split(";")[0].trim().toLowerCase();
	// a stored file is read where it lies (no copy of a 1.5 GB source); a request body is written once, named by what it is
	const inExt = EXT[real] || (type.startsWith("audio/") ? ".m4a" : ".mp4");
	const source = stored ?? path.join(dir, `${hash}-in${inExt}`);
	if (bytes && !fs.existsSync(source)) fs.writeFileSync(source, bytes);
	let file = source;
	if (kind === "video") {
		// The models read MP4 / MOV; a piece of a clip is cut out (re-encoded, so it starts on its first frame).
		if (cut || real !== "mp4") {
			file = path.join(dir, `${hash}.mp4`);
			const range = cut ? ["-ss", cut.from.toFixed(3), "-i", source, "-t", cut.length.toFixed(3)] : ["-i", source];
			if (!fs.existsSync(file)) await ffmpeg([...range, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", file], "The clip couldn't be prepared");
		}
	} else if (cut || !(real === "mp3" || real === "wav")) {
		// Avatars read MP3 / WAV: a clip's own sound, any other container (an MP4 export, M4A, AAC, OGG…), a piece — an MP3.
		file = path.join(dir, `${hash}.mp3`);
		if (!fs.existsSync(file)) await toMp3(source, cut, file);
	}
	const seconds = await probe(file)
		.then((p) => (p.duration > 0 ? Math.round(p.duration * 100) / 100 : undefined))
		.catch(() => undefined);
	keepReference(hash, { file, urls: {}, kind, seconds, at: Date.now(), source, cut, format: kind === "audio" && file !== source ? "mp3" : real });
	return { assetId: hash, seconds };
}
