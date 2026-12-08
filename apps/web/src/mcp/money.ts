// Claude's money: every paid step is estimated from the same bundled Modal catalog the Generate buttons use, checked
// against this video's budget, then recorded at Modal's measured job cost. Modal has no prepaid-balance endpoint here:
// status means a verified private deployment, with today's reported spend and its daily cap when the backend provides them.
import type { GenerationBackend } from "@/ai/generation-backend";
import { activePointBackend } from "@/cloud/client";
import { EditorCore } from "@/core";
import { falChoice, serviceModelsNow, useFal } from "@/fal/client";
import { apiOf, type FalModel, falModel, price, usd } from "@/fal/models";
import type { AiApi } from "@/fal/video";
import type { ModalView } from "@/settings/modal-shared";
import { useServices } from "@/settings/services-store";
import { platformOf, speechUsd } from "@/wavespeed/voice-platforms";
import { chosenModel as studioLipsyncModel } from "@/studio/client/actions";
import { LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { claudeCall } from "./context";

const HEADERS = { "X-Studio": "1", "Content-Type": "application/json" };
/** Only current media routing is labelled; old ids in historical spend remain readable as raw ids. */
export const API_LABEL: Partial<Record<AiApi, string>> = { modal: "Modal", wavespeed: "WaveSpeed" };
const apiLabel = (api: string) => API_LABEL[api as AiApi] ?? api;

export interface Budget {
	limit: number;
	budget: number;
	/** Whether the user named this project's own budget. */
	own: boolean;
	spent: number;
	left: number;
	byApi: Record<string, number>;
	steps: Array<{ at: number; what: string; usd: number; api: string; job?: string }>;
	/** "balance": no per-video cap unless the user named this video's budget; "video": the budget caps every video. */
	mode?: "balance" | "video";
	/** Whether `left` stops a paid step. */
	capped?: boolean;
}

/** Whether this video's budget stops a step (older servers: always). */
const isCapped = (b: Budget) => b.capped !== false;

const projectId = () => EditorCore.getInstance().project.getActiveOrNull()?.metadata.id ?? "";

async function budgetCall(init?: RequestInit, query = ""): Promise<Budget> {
	const res = await fetch(`/api/mcp/budget${query}`, { headers: HEADERS, ...init });
	const j = (await res.json().catch(() => ({}))) as Budget & { error?: string };
	if (!res.ok || j.error) throw new Error(j.error || "Gaziyav couldn't read the budget. Try again.");
	return j;
}

export const readBudget = (project = projectId()) => budgetCall(undefined, `?project=${encodeURIComponent(project)}`);
export const saveBudget = (usd: number) => budgetCall({ method: "POST", body: JSON.stringify({ project: projectId(), budget: usd }) });
const recordSpend = (what: string, usd: number, api: AiApi, job?: string, project = projectId()) => budgetCall({ method: "POST", body: JSON.stringify({ project, spend: { what, usd, api, ...(job ? { job } : {}) } }) });

/** «$0.40 of $1.00 spent, $0.60 left (Modal $0.40)»; in balance mode there is no per-video cap. */
export function budgetLine(b: Budget): string {
	const by = Object.entries(b.byApi)
		.filter(([, v]) => v > 0)
		.map(([api, v]) => `${apiLabel(api)} ${usd(v)}`)
		.join(", ");
	if (!isCapped(b)) return `this video: ${usd(b.spent)} spent${by ? ` (${by})` : ""} · no per-video cap: paid steps run while the selected service accepts them`;
	return `this video: ${usd(b.spent)} of ${usd(b.budget)} spent, ${usd(b.left)} left${by ? ` (${by})` : ""}${b.own ? "" : " — the default budget; the user can name another"}`;
}

// ───────────────────────── Modal status ─────────────────────────

export interface Balance {
	key: boolean;
	reachable?: boolean;
	/** Modal does not report a prepaid balance through this API, so this stays null. */
	usd: number | null;
	note?: string;
	/** Today's backend-reported spend, when available (never invented as zero). */
	spent?: number | null;
	/** The configured daily backend cap, when available. */
	limit?: number;
	/** When it refused a paid job for an empty balance (the last 15 min): its models are blocked until then. */
	empty?: number;
}

export type Balances = { modal: Balance } & Partial<Record<AiApi, Balance>>;

const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);
/** «Modal: EMPTY (refused 02:09) — Modal models blocked». */
export const emptyLine = (api: AiApi, at: number) => `${apiLabel(api)}: EMPTY (refused ${clock(at)}) — ${apiLabel(api)} models blocked`;

async function cloud<T>(path: string, body?: unknown): Promise<T> {
	const res = await fetch(`/api/cloud/${path}`, { method: body === undefined ? "GET" : "POST", headers: HEADERS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
	const j = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok || (j.error && !path.startsWith("status"))) throw new Error(j.error || `HTTP ${res.status}`);
	return j;
}

type ModelStatus = { connected?: boolean; configured?: boolean; backend?: GenerationBackend; balance?: number | null; error?: string | null };
type ServicesWithEmpty = { empty?: Record<string, { since?: number; held?: boolean }> };

/** The server's saved selection is available before either editor status store has loaded. */
async function pricingBackend(): Promise<GenerationBackend> {
	const local = await cloud<ModelStatus>("status?check=0").catch(() => null);
	return local?.backend ?? activePointBackend();
}

async function modalView(): Promise<ModalView | null> {
	const res = await fetch("/api/services/modal", { headers: HEADERS }).catch(() => null);
	if (!res?.ok) return null;
	return (await res.json().catch(() => null)) as ModalView | null;
}

/** The chosen service's connection and account status. */
export async function balances(backend = activePointBackend()): Promise<Balances> {
	const [status, view] = await Promise.all([
		cloud<ModelStatus>(`status?service=${backend}`).catch((error): ModelStatus => ({ connected: false, error: (error as Error).message })),
		modalView(),
	]);
	const services = (await useServices.getState().load().catch(() => null)) as ServicesWithEmpty | null;
	const held = services?.empty?.modal;
	const out: Balances = {
		modal: {
			key: backend === "modal" ? status.configured ?? (status.connected === true || view?.configured === true) : view?.configured === true,
			...(backend === "modal" && { reachable: status.connected }),
			usd: null,
			spent: view?.spent ?? null,
			...(typeof view?.limit === "number" ? { limit: view.limit } : {}),
			note: backend === "modal" ? status.error ?? undefined : undefined,
		},
	};
	if (held?.held && typeof held.since === "number") out.modal.empty = held.since;
	if (backend === "wavespeed") {
		const wave = services?.empty?.wavespeed;
		out.wavespeed = { key: status.configured ?? status.connected === true, reachable: status.connected, usd: status.balance ?? null, note: status.error ?? undefined, ...(wave?.held && typeof wave.since === "number" && { empty: wave.since }) };
	}
	return out;
}

const balanceText = (b: Balances) => {
	const wave = b.wavespeed;
	if (wave) {
		if (wave.empty) return emptyLine("wavespeed", wave.empty);
		if (!wave.key) return `WaveSpeed not connected${wave.note ? ` (${wave.note})` : ""}`;
		if (wave.reachable === false) return wave.note || "WaveSpeed key saved. Connection could not be checked.";
		return `WaveSpeed connected${wave.usd === null ? "" : ` · ${usd(wave.usd)} credits available`}`;
	}
	const m = b.modal;
	if (m.empty) return emptyLine("modal", m.empty);
	if (!m.key) return `Modal not connected${m.note ? ` (${m.note})` : ""}`;
	if (m.reachable === false) return m.note || "Modal connection saved. Connection could not be checked.";
	const today = typeof m.spent === "number" ? ` · ${usd(m.spent)} today` : "";
	const cap = typeof m.limit === "number" ? ` · daily cap ${usd(m.limit)}` : "";
	return `Modal connected · pay as you go${today}${cap}`;
};

/** Whether Modal can't take a paid step now (not connected, a recent refusal, or a reported balance at $0). */
const dry = (b: Balance) => !b.key || !!b.empty || (b.usd !== null && b.usd <= 0);
const blocked = (b: Balance, cost: number) => dry(b) || (b.usd !== null && b.usd + 1e-9 < cost);
const unavailable = (): Balance => ({ key: false, usd: null });

// ───────────────────────── the gate on every paid Claude step ─────────────────────────

/** Throws before upload when the step exceeds the video's cap or Modal cannot accept it. */
export async function gate(what: string, cost: number, api: AiApi, other?: string, again = false, project?: string): Promise<Budget> {
	const b = await readBudget(project);
	if (isCapped(b) && cost > b.left + 1e-9) {
		throw new Error(
			`Not run: ${what} costs ${usd(cost)} on ${apiLabel(api)}, more than this video's budget has left (${usd(b.left)} of ${usd(b.budget)}). Nothing was spent. Pick a cheaper option (price_plan with model:"cheapest", shorter, lower quality) or ask the user once whether to raise the budget; if yes, price_plan {budget: <new total>} and call again.`,
		);
	}
	if (api !== "modal" && api !== "wavespeed") throw new Error(`Not run: ${api} is not an available media provider. Use a model from price_plan. Nothing was spent.`);
	const bal = (await balances(api))[api] ?? unavailable();
	const label = apiLabel(api);
	const instead = other ? ` Use ${other} instead.` : ` Pick another ${label} model (price_plan {kind, mode} lists them).`;
	if (!bal.key) throw new Error(`Not run: ${label} is not connected${bal.note ? ` (${bal.note})` : ""}.${instead} Or tell the user to connect it in Gaziyav → Settings → Services.`);
	if (bal.empty && !again) throw new Error(`Not run: ${emptyLine(api, bal.empty)} (it refused a paid job; kept 15 min). Nothing was spent.${instead} Once the user has fixed the limit or account, the same call with again:true tries it.`);
	if (bal.usd !== null && bal.usd + 1e-9 < cost) throw new Error(`Not run: ${label} has ${usd(bal.usd)} left, this costs ${usd(cost)}. Nothing was spent.${instead}`);
	return b;
}

/** The media APIs that cannot take a paid step now. */
export async function blockedApis(): Promise<Set<AiApi>> {
	const b = await balances();
	return new Set((Object.keys(b) as AiApi[]).filter((api) => dry(b[api] ?? unavailable())));
}

/** After a paid step ran: record Modal's measured cost once per generation and return the line Claude reports. */
export async function charged(what: string, cost: number, api: AiApi, job?: string, project?: string): Promise<string> {
	const b = await recordSpend(what, cost, api, job, project);
	return `charged ${usd(cost)} on ${apiLabel(api)} · ${budgetLine(b)}`;
}

/** A Claude call (not the user's buttons or Gaziyav AI): only then the connector budget applies. */
export const underBudget = () => claudeCall() !== null;

// ───────────────────────── prices of planned steps ─────────────────────────

export interface PlanItem {
	kind: "image" | "video" | "voice" | "lipsync";
	model?: string;
	mode?: string;
	duration?: number;
	quality?: string;
	aspect?: string;
	count?: number;
	chars?: number;
	audio?: boolean;
	/** How many reference pictures go with it (cast photos, a style). */
	refs?: number;
}

interface Priced {
	line: string;
	each: number;
	total: number;
	api: AiApi | null;
	model?: string;
	error?: string;
}

interface CloudModel {
	id: string;
	title: string;
	api?: AiApi;
	usd?: number;
	limits?: { supported_durations_seconds?: number[]; supported_qualities?: string[]; supported_aspect_ratios?: string[] };
	/** Modal schema inputs (generate's `options` are set by these names) and model marks. */
	fields?: Array<{ name: string; role: string; type: string; required: boolean; default?: unknown; options?: Array<string | number>; min?: number; max?: number; maxItems?: number }>;
	unit?: "second" | "run";
	spicy?: boolean;
}

const canvasAspect = () => {
	const c = EditorCore.getInstance().project.getActiveOrNull()?.settings.canvasSize;
	return c && c.width > c.height ? "16:9" : "9:16";
};

async function cloudModels(backend: GenerationBackend, kind: "image" | "video", mode?: string, query?: string): Promise<CloudModel[]> {
	const q = new URLSearchParams();
	if (mode) q.set("mode", mode);
	if (query) q.set("q", query);
	q.set("service", backend);
	return (await cloud<{ models?: CloudModel[] }>(`models/${kind}?${q}`)).models ?? [];
}

/** What the server's one resolver says a named id means for a mode. */
export type Resolved = { id: string; note?: string } | { error: string };

/** A kind's (and video mode's) Modal models, plus the resolution of a named id used by both pricing and generation. */
export async function cloudModelsFor(kind: "image" | "video", mode: string | undefined, named?: string, backend = activePointBackend()): Promise<{ list: CloudModel[]; resolved?: Resolved }> {
	const m = kind === "video" ? mode || "text" : undefined;
	const q = [m ? `mode=${encodeURIComponent(m)}` : "", `service=${backend}`, named && named !== "cheapest" && kind === "video" ? `model=${encodeURIComponent(named)}` : ""].filter(Boolean).join("&");
	const j = await cloud<{ models?: CloudModel[]; resolved?: Resolved }>(`models/${kind}${q ? `?${q}` : ""}`);
	const list = j.models ?? [];
	if (!named || named === "cheapest") return { list };
	if (kind === "video") return { list, resolved: j.resolved };
	return { list, resolved: list.some((x) => x.id === named) ? { id: named } : { error: `There is no picture model «${named}». Picture models: ${list.slice(0, 24).map((x) => x.id).join(", ")}` } };
}

/** What a priced step is asked for: a model that makes exactly this wins over one that would round it. */
export interface Want {
	duration?: number;
	quality?: string;
	aspect?: string;
}

interface Limited {
	id: string;
	usd?: number;
	limits?: { supported_durations_seconds?: number[]; supported_qualities?: string[]; supported_aspect_ratios?: string[] };
}

export interface Fit<M, I> {
	model: M;
	cost: number;
	input: I;
	of: number;
	exact: boolean;
}

/** The cheapest compatible Modal model, priced locally by the same estimator used before generation. */
export async function cheapestOf<M extends Limited, I extends object>(kind: "image" | "video", list: M[], want: Want, build: (m: M) => I, backend = activePointBackend()): Promise<Fit<M, I>> {
	const listed = (m: M) => (m.usd && m.usd > 0 ? m.usd : Number.POSITIVE_INFINITY);
	const tried = await Promise.all(
		[...list].sort((a, b) => listed(a) - listed(b)).slice(0, backend === "wavespeed" ? 8 : 40).map(async (m) => {
			try {
				const input = build(m);
				return { m, input, cost: (await cloud<{ cost: number }>("estimate", input)).cost, why: "" };
			} catch (error) {
				return { m, input: {} as I, cost: Number.NaN, why: (error as Error).message };
			}
		}),
	);
	const fits = tried.filter((t) => Number.isFinite(t.cost) && t.cost >= 0);
	if (!fits.length) throw new Error(`no ${kind} model takes these inputs${tried.find((t) => t.why)?.why ? ` (${tried.find((t) => t.why)?.why})` : ""}`);
	const asked = (m: M) => {
		const d = m.limits?.supported_durations_seconds ?? [];
		const q = m.limits?.supported_qualities ?? [];
		const a = m.limits?.supported_aspect_ratios ?? [];
		return (kind !== "video" || !want.duration || !d.length || d.includes(want.duration)) && (!want.quality || !q.length || q.includes(want.quality)) && (!want.aspect || !a.length || a.includes(want.aspect));
	};
	const exact = fits.filter((t) => asked(t.m));
	const best = (exact.length ? exact : fits).reduce((a, b) => (b.cost < a.cost ? b : a));
	return { model: best.m, cost: best.cost, input: best.input, of: fits.length, exact: exact.length > 0 };
}

/** A planned step's request for one model, priced before anything is uploaded (the inputs as counts). */
function planInput(kind: "image" | "video", m: CloudModel, it: PlanItem): Record<string, unknown> {
	const durations = m.limits?.supported_durations_seconds ?? [];
	const want = Number(it.duration) || 5;
	const duration = durations.length ? durations.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : want;
	const aspect = it.aspect || canvasAspect();
	const mode = kind === "video" && it.mode && it.mode !== "text" ? it.mode : undefined;
	const refs = Math.max(0, Math.round(Number(it.refs) || 0));
	const input: Record<string, unknown> = { kind, prompt: "price", model: m.id, backend: m.api === "wavespeed" ? "wavespeed" : "modal", live: false };
	if (kind === "video") {
		input.duration_seconds = duration;
		if (mode) input.mode = mode;
		if (it.audio !== undefined) input.generate_audio = it.audio;
		if (mode === "image" || mode === "frames") input.reference_count = 1;
		if (mode === "frames") input.end_image_asset_ids = ["planned"];
		if (mode === "edit" || mode === "extend" || mode === "motion") input.reference_video_duration_seconds = duration;
		if (mode === "avatar") input.reference_audio_duration_seconds = duration;
		if (mode === "motion" || mode === "avatar") input.reference_count = 1;
		if (mode === "reference") input.reference_count = Math.max(1, refs);
	} else if (refs) input.reference_count = refs;
	if (m.limits?.supported_aspect_ratios?.includes(aspect)) input.aspect_ratio = aspect;
	const q = m.limits?.supported_qualities ?? [];
	if (it.quality && q.includes(it.quality)) input.quality = it.quality;
	else if (q.length) input.quality = q[0];
	return input;
}

async function priceCloud(it: PlanItem, n: number, backend: GenerationBackend): Promise<Priced> {
	const kind = it.kind as "image" | "video";
	const { list, resolved } = await cloudModelsFor(kind, kind === "video" ? it.mode : undefined, it.model, backend);
	if (!list.length) return { line: `${kind}: no model${it.mode && it.mode !== "text" ? ` does "${it.mode}"` : ""} (connect the service in Settings → Services)`, each: 0, total: 0, api: null, error: "no model" };
	let picks = list;
	let note = "";
	if (it.model && it.model !== "cheapest") {
		if (!resolved || "error" in resolved) return { line: `${kind}: ${resolved && "error" in resolved ? resolved.error : `no model "${it.model}"`}`, each: 0, total: 0, api: null, error: "unknown model" };
		const m = list.find((x) => x.id === resolved.id);
		if (!m) return { line: `${kind}: no model "${it.model}" (price_plan {kind:"${kind}"${it.mode ? `, mode:"${it.mode}"` : ""}} lists them)`, each: 0, total: 0, api: null, error: "unknown model" };
		picks = [m];
		note = resolved.note ? ` (${resolved.note})` : "";
	} else if (!it.model) {
		const d = list.find((x) => (x as CloudModel & { default?: boolean }).default);
		if (d) picks = [d];
	}
	let fit: Fit<CloudModel, Record<string, unknown>>;
	try {
		fit = await cheapestOf(kind, picks, { duration: kind === "video" ? Number(it.duration) || 5 : undefined, quality: it.quality, aspect: it.aspect || canvasAspect() }, (m) => planInput(kind, m, it), backend);
	} catch (error) {
		return { line: `${kind}: can't price (${(error as Error).message})`, each: 0, total: 0, api: null, error: (error as Error).message };
	}
	const made = fit.input.duration_seconds ?? it.duration ?? 5;
	const what = kind === "video" ? `${made} s${fit.input.quality ? ` ${fit.input.quality}` : ""}${it.mode && it.mode !== "text" ? ` from ${it.mode}` : ""}` : `picture${it.refs ? ` with ${it.refs} reference${it.refs === 1 ? "" : "s"}` : ""}`;
	const which = picks.length > 1 ? ` · the cheapest of ${fit.of} that take it${fit.exact ? "" : " (none makes it exactly as asked: the nearest)"}` : "";
	const api = fit.model.api === "wavespeed" ? "wavespeed" : "modal";
	return { line: `${kind} ×${n} · ${fit.model.title} [${fit.model.id}] (${apiLabel(api)}) · ${what} · ≈ ${usd(fit.cost)} each${which}${note}`, each: fit.cost, total: fit.cost * n, api, model: fit.model.id };
}

type SpeechTask = "tts" | "lipsync";

async function prepareSpeechCatalog(backend: GenerationBackend): Promise<void> {
	if (useFal.getState().status?.backend === backend) return;
	const status = await useFal.getState().refresh();
	if (status?.backend !== backend) throw new Error("Could not confirm the generation service for speech pricing. Refresh Settings → Services and try again.");
}

/** Resolve the same default (including a clip's Lipsync draft) that generation uses. */
function speechCatalog(task: SpeechTask) {
	const picked = task === "lipsync" ? falModel(studioLipsyncModel(projectId()).id) ?? falChoice(task) : falChoice(task);
	const api = apiOf(picked);
	const list = serviceModelsNow(task).filter((m) => m.task === task && apiOf(m) === api && (task !== "tts" || platformOf(m.id)));
	return { picked, api, list };
}

function chooseSpeechModel(task: SpeechTask, catalog: ReturnType<typeof speechCatalog>, named: string | undefined, amount: number): FalModel | undefined {
	const name = named?.trim();
	if (!name) return catalog.picked;
	if (task === "tts") {
		if (name === "cheapest") return [...catalog.list].sort((a, b) => a.usd - b.usd)[0] ?? catalog.picked;
		const model = falModel(name);
		return model?.task === task && apiOf(model) === catalog.api && platformOf(model.id) ? model : undefined;
	}
	if (name === "cheapest") {
		return catalog.list
			.filter((m) => (m.maxSeconds === undefined || amount <= m.maxSeconds) && (m.minSeconds === undefined || amount >= m.minSeconds))
			.sort((a, b) => price(a, amount, a.usd) - price(b, amount, b.usd))[0];
	}
	const low = name.toLowerCase();
	return catalog.list.find((m) => m.id === name)
		?? catalog.list.find((m) => m.id.toLowerCase() === low || m.title.toLowerCase() === low)
		?? catalog.list.find((m) => m.id.toLowerCase().includes(low) || m.title.toLowerCase().includes(low));
}

/** A speech model's platform in a price row: ready voices and sample-based voice support. */
function voiceNote(m: FalModel): string {
	const platform = platformOf(m.id);
	if (!platform) return "";
	const add = platform.clone ? (platform.clone.usd > 0 ? `, own voice ${usd(platform.clone.usd)} once` : ", own voice from a sample") : ", no own voices";
	return ` · ${platform.title} voices (${platform.voices.length} ready${add})`;
}

const unknownPriceItem = (it: PlanItem): Priced => ({
	line: `${String(it.kind)}: not a kind of price_plan (image, video, voice, lipsync)`,
	each: 0, total: 0, api: null, error: "unknown kind",
});

async function speechPricer(backend: GenerationBackend) {
	await prepareSpeechCatalog(backend);
	const catalog = { tts: speechCatalog("tts"), lipsync: speechCatalog("lipsync") };
	return (it: PlanItem, n: number) => priceTable(it, n, catalog);
}

function priceTable(it: PlanItem, n: number, catalogs: Record<SpeechTask, ReturnType<typeof speechCatalog>>): Priced {
	const chars = Math.max(1, Math.round(Number(it.chars) || 300));
	const seconds = Math.max(1, Number(it.duration) || (it.chars ? chars / 15 : 10));
	if (it.kind !== "voice" && it.kind !== "lipsync") return unknownPriceItem(it);
	const task = it.kind === "voice" ? "tts" : "lipsync";
	const catalog = catalogs[task];
	const label = apiLabel(catalog.api);
	const amount = task === "tts" ? chars : seconds + LIPSYNC_TAIL_SECONDS;
	const model = chooseSpeechModel(task, catalog, it.model, amount);
	if (!model) return { line: `${it.kind}: no model "${it.model ?? "default"}" on ${label}`, each: 0, total: 0, api: null, error: "unknown model" };
	if (task === "tts") {
		const each = speechUsd(model, chars, model.usd);
		return { line: `voice ×${n} · ${model.title} (${label}) · ${chars} characters · ≈ ${usd(each)} each`, each, total: each * n, api: catalog.api, model: model.id };
	}
	const voiceUsd = it.chars ? speechUsd(catalogs.tts.picked, chars) : 0;
	const each = price(model, amount, model.usd) + voiceUsd;
	return { line: `lipsync ×${n} · ${model.title} (${label}) · ${Math.round(seconds)} s${it.chars ? ` + the voice ≈ ${usd(voiceUsd)}` : ""} · ≈ ${usd(each)} each`, each, total: each * n, api: catalog.api, model: model.id };
}

/** price_plan: estimate each item and check the total against the budget and selected service. */
export async function pricePlan(args: Record<string, unknown>): Promise<string> {
	if (args.budget !== undefined) {
		const v = Number(args.budget);
		if (!Number.isFinite(v) || v < 0) throw new Error("budget: a number of US dollars, e.g. 5.");
		await saveBudget(v);
	}
	const items = (Array.isArray(args.items) ? args.items : []) as PlanItem[];
	const backend = await pricingBackend();
	const [b, bal] = await Promise.all([readBudget(), balances(backend)]);
	if (!items.length) {
		if (!args.kind) return `Spent: ${budgetLine(b)}.\nBalances: ${balanceText(bal)}.${args.budget !== undefined ? "" : "\nGive items to price a plan, or kind (and mode) to list the models with estimates."}`;
		return `${await modelList(backend, String(args.kind), typeof args.mode === "string" ? args.mode : undefined, typeof args.query === "string" ? args.query : undefined, typeof args.model === "string" ? args.model : undefined)}\nBudget: ${budgetLine(b)}.\nBalances: ${balanceText(bal)}.`;
	}
	await useServices.getState().load();
	const priceSpeech = items.some((item) => item?.kind === "voice" || item?.kind === "lipsync") ? await speechPricer(backend) : unknownPriceItem;
	const priced: Priced[] = [];
	for (const it of items.slice(0, 40)) {
		const n = Math.max(1, Math.min(50, Math.round(Number(it.count) || 1)));
		try {
			priced.push(it.kind === "image" || it.kind === "video" ? await priceCloud(it, n, backend) : priceSpeech(it, n));
		} catch (error) {
			priced.push({ line: `${it.kind}: can't price (${(error as Error).message})`, each: 0, total: 0, api: null, error: (error as Error).message });
		}
	}
	const total = priced.reduce((sum, p) => sum + p.total, 0);
	const byApi: Partial<Record<AiApi, number>> = {};
	for (const p of priced) if (p.api && p.total) byApi[p.api] = (byApi[p.api] ?? 0) + p.total;
	const billedServices = Object.keys(byApi) as AiApi[];
	const short = billedServices.filter((api) => blocked(bal[api] ?? unavailable(), byApi[api] ?? 0));
	const capped = isCapped(b);
	const over = capped && total > b.left + 1e-9;
	const fits = !over && !short.length && !priced.some((p) => p.error);
	const lines = priced.map((p, i) => `${i + 1}. ${p.line}${p.total && p.total !== p.each ? ` = ≈ ${usd(p.total)}` : ""}`);
	lines.push(`Total ${usd(total)} (estimate) · ${budgetLine(b)}.`);
	lines.push(
		fits
			? capped
				? `Fits: ${usd(b.left - total)} would be left. Go ahead; each paid call records the service's reported cost.`
				: `${billedServices.length === 1 ? apiLabel(billedServices[0]) : "The selected service"} can take it. Each paid call records the service's reported cost.`
			: over
				? `Over the budget by ${usd(total - b.left)}: use free sources (library, motion layers, web images, the user's media) or cheaper items (model:"cheapest", shorter, lower quality); or ask the user once to raise the budget (price_plan {budget}).`
				: short.length
					? `Can't run on ${short.map((a) => { const row = bal[a] ?? unavailable(); return row.empty ? emptyLine(a, row.empty) : !row.key ? `${apiLabel(a)} (not connected)` : `${apiLabel(a)} (balance ${usd(row.usd as number)})`; }).join("; ")}: connect it or adjust its limit; another media provider is never substituted.`
					: "Some items can't be priced: fix them (see above).",
	);
	lines.push(`Balances: ${balanceText(bal)}.`);
	return lines.join("\n");
}

/** A Modal model's own inputs in a line: «prompt*, image*, last_image, duration 4–15, resolution 480p|720p, seed». */
export function inputsLine(fields: NonNullable<CloudModel["fields"]>): string {
	return fields
		.map((f) => {
			const range = f.options?.length ? ` ${f.options.join("|")}` : f.min !== undefined && f.max !== undefined ? ` ${f.min}–${f.max}` : f.type === "boolean" ? ` true|false` : f.maxItems ? ` (up to ${f.maxItems})` : "";
			return `${f.name}${f.required ? "*" : ""}${range}${f.default !== undefined && typeof f.default !== "object" ? ` [${String(f.default)}]` : ""}`;
		})
		.join(", ");
}

/** How many rows of a list one answer prints (`query` narrows it). */
const LIST_ROWS = 40;

/** The models of a kind (a video mode's) with their estimates, cheapest first. */
async function modelList(backend: GenerationBackend, kind: string, mode?: string, query?: string, model?: string): Promise<string> {
	await useServices.getState().load();
	if (kind === "image" || kind === "video") {
		const m = kind === "video" ? mode || "text" : undefined;
		const list = await cloudModels(backend, kind, m, query);
		const label = apiLabel(backend);
		const one = model ? list.find((x) => x.id === model) : undefined;
		if (model && !one) return `No ${kind}${m ? ` ${m}-mode` : ""} model "${model}" on ${label} (price_plan {kind:"${kind}"${m ? `, mode:"${m}"` : ""}} lists them).`;
		if (one) return `${one.id} · ${one.title} (${label}) ≈ ${one.usd ? usd(one.usd) : "?"}${one.unit === "second" ? "/s" : ""}${one.fields?.length ? `\ntakes (* = needed; [x] = its default): ${inputsLine(one.fields)}\nSettings other than prompt, duration, aspect, quality, seed, negative and audio go in generate {options:{name: value}}.` : ""}`;
		const row = (x: CloudModel) =>
			`- ${x.id} · ${x.title} (${label}) ${x.usd ? `≈ ${usd(x.usd)}` : "?"}${kind === "video" && x.limits?.supported_durations_seconds?.length ? ` · ${x.limits.supported_durations_seconds.length > 6 ? `${Math.min(...x.limits.supported_durations_seconds)}–${Math.max(...x.limits.supported_durations_seconds)}` : x.limits.supported_durations_seconds.join("/")} s` : ""}${x.limits?.supported_qualities?.length ? ` · ${x.limits.supported_qualities.join("/")}` : ""}${x.spicy ? " · uncensored" : ""}${(x as CloudModel & { default?: boolean }).default ? " · default" : ""}`;
		const more = list.length > LIST_ROWS ? `\n… ${list.length - LIST_ROWS} more: price_plan {kind:"${kind}"${m ? `, mode:"${m}"` : ""}, query:"<words of a name>"} narrows the list; price_plan {kind, ${m ? "mode, " : ""}model:"<id>"} prints a model's own inputs.` : "";
		return `${kind}${m ? ` ${m}-mode` : ""} models on ${label}${query ? ` matching "${query}"` : ""} (${list.length}, cheapest first; estimate per ${kind === "video" ? "second at the model's start settings" : "picture"}${kind === "video" ? "; other modes: price_plan {kind:\"video\", mode}" : ""}):\n${list.slice(0, LIST_ROWS).map(row).join("\n")}${more}`;
	}
	if (kind !== "voice" && kind !== "lipsync") return `Unknown price_plan kind "${kind}": image, video, voice or lipsync.`;
	await prepareSpeechCatalog(backend);
	const task = kind === "voice" ? "tts" : "lipsync";
	const catalog = speechCatalog(task);
	const label = apiLabel(catalog.api);
	const row = (m: FalModel) => `- ${m.id} · ${m.title} (${label}) ≈ ${usd(m.usd)}/${m.unit}${kind === "voice" ? voiceNote(m) : ""}${m.id === catalog.picked.id ? " · in use" : ""}`;
	if (model && model !== "cheapest") {
		const selected = chooseSpeechModel(task, catalog, model, 0);
		return selected ? row(selected) : `No ${kind} model "${model}" on ${label} (price_plan {kind:"${kind}"} lists them).`;
	}
	return `${kind} models on ${label} (cheapest first):\n${catalog.list.map(row).join("\n")}${kind === "voice" ? "\n(generate kind:voice speaks through the one in use, or through model:\"<id>\" for one call; estimated by characters. A model speaks only its own platform's voices — find_content {kind:\"voice\"} lists those of the one in use. Sample-based voices added by the user remain available; adding one is done in the app, never by a call here.)" : "\n(generate kind:lipsync takes model: one of these ids or \"cheapest\"; without it the one in use runs.)"}`;
}
