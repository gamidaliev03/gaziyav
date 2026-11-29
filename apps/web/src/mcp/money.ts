// Claude's money: every paid step priced from the app's own tables before it runs (the same numbers the buttons show:
// fal.ai, kie.ai, ArgoLink), the providers' balances, and this video's budget. By default (the taste profile's "balance"
// mode, A7) there is no per-video cap: a paid step stops only when its provider can't pay for it — its balance is lower,
// or it refused a job for an empty balance in the last 15 min (ai/empty.ts: «fal.ai: EMPTY (refused 02:09)»). A budget the
// user names for a video (price_plan {budget}), or the "video" mode, caps it. A step that runs says what it charged. The
// app's own buttons and Gaziyav AI keep asking the user in the app (cloud/spend.ts): none of this applies to them.
import { EditorCore } from "@/core";
import { checkArgoKey, checkKieKey, falBalance, jobServiceNow, keysOf, serviceModelsNow, unitPrice, useFal } from "@/fal/client";
import { SERVICE_NAMES } from "@/settings/jobs";
import { useServices } from "@/settings/services-store";
import { type FalModel, type FalTask, apiOf, chosenModel, falModel, price, usd } from "@/fal/models";
import type { AiApi } from "@/fal/video";
import { platformOf, speechUsd } from "@/wavespeed/voice-platforms";
import { CREDIT_USD } from "@/kie/catalog";
import { chosenModel as studioLipsyncModel } from "@/studio/client/actions";
import { LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { claudeCall } from "./context";
import { OWN_TABLE_SECONDS } from "@/owngpu/catalog";
import { useOwn } from "@/owngpu/components/own-status";
import { FALLBACK_RATE, fallbackStart, waitText } from "@/owngpu/price";

const HEADERS = { "X-Studio": "1", "Content-Type": "application/json" };
export const API_LABEL: Record<AiApi, string> = { fal: "The AI service", kie: "kie.ai", argo: "ArgoLink", wavespeed: "WaveSpeed", own: "Own card" };

export interface Budget {
	limit: number;
	budget: number;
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

export const readBudget = () => budgetCall(undefined, `?project=${encodeURIComponent(projectId())}`);
export const saveBudget = (usd: number) => budgetCall({ method: "POST", body: JSON.stringify({ project: projectId(), budget: usd }) });
const recordSpend = (what: string, usd: number, api: AiApi, job?: string) => budgetCall({ method: "POST", body: JSON.stringify({ project: projectId(), spend: { what, usd, api, ...(job ? { job } : {}) } }) });

/** «$0.40 of $1.00 spent, $0.60 left (fal.ai $0.30, kie.ai $0.10)»; in balance mode «$2.38 spent (…) · no per-video cap». */
export function budgetLine(b: Budget): string {
	const by = Object.entries(b.byApi)
		.filter(([, v]) => v > 0)
		.map(([api, v]) => `${API_LABEL[api as AiApi] ?? api} ${usd(v)}`)
		.join(", ");
	if (!isCapped(b)) return `this video: ${usd(b.spent)} spent${by ? ` (${by})` : ""} · no per-video cap: paid steps run while the provider's balance covers them`;
	return `this video: ${usd(b.spent)} of ${usd(b.budget)} spent, ${usd(b.left)} left${by ? ` (${by})` : ""}${b.own ? "" : " — the default budget; the user can name another"}`;
}

// ───────────────────────── balances ─────────────────────────

export interface Balance {
	key: boolean;
	usd: number | null;
	note?: string;
	/** When it refused a paid job for an empty balance (the last 15 min): its models are blocked until then. */
	empty?: number;
}

const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);
/** «fal.ai: EMPTY (refused 02:09) — fal.ai models blocked». */
export const emptyLine = (api: AiApi, at: number) => `${API_LABEL[api]}: EMPTY (refused ${clock(at)}) — ${API_LABEL[api]} models blocked`;

/** Which providers have a key, and what each has left (null: the provider doesn't say). */
export async function balances(): Promise<Record<AiApi, Balance>> {
	const s = await useFal.getState().refresh();
	const out: Record<AiApi, Balance> = { fal: { key: false, usd: null }, kie: { key: !!s?.kie.key, usd: null }, argo: { key: false, usd: null }, wavespeed: { key: !!s?.key, usd: null }, own: { key: false, usd: null } };
	// the own card: the Vast.ai balance and the machine's state in a word (docs/OWN-GPU.md §11)
	const own = await useOwn.getState().load().catch(() => null);
	if (own?.key) out.own = { key: true, usd: own.balance, note: ownNote(own.machine) };
	for (const [api, at] of Object.entries(s?.empty ?? {}) as Array<[AiApi, number]>) if (out[api] && typeof at === "number") out[api].empty = at;
	await Promise.all([
		out.wavespeed.key
			? falBalance().then((v) => {
					out.wavespeed.usd = v;
				})
			: null,
		out.kie.key
			? checkKieKey()
					.then((r) => {
						if (r.ok && typeof r.credits === "number") Object.assign(out.kie, { usd: r.credits * CREDIT_USD, note: `${Math.round(r.credits)} credits` });
						else out.kie.note = r.error;
					})
					.catch(() => {})
			: null,
		out.argo.key
			? checkArgoKey()
					.then((r) => {
						if (r.ok && typeof r.available === "number") out.argo.usd = r.available;
						else out.argo.note = r.error;
					})
					.catch(() => {})
			: null,
	]);
	// a balance read now says more than a refusal remembered: a positive one (a top-up) lifts the EMPTY mark
	for (const b of Object.values(out)) if (b.empty && b.usd !== null && b.usd > 0) delete b.empty;
	return out;
}

/** The machine in the balances line: «card off (the first own step adds the start)» / «card on (RTX 5090, $0.81/h), gives back in 4 min». */
function ownNote(m: { state: string; card?: string; usdHour?: number; idleReturnsAt?: number }): string {
	if (m.state === "off" || m.state === "failed") return "Vast.ai · card off: the first own step adds the start once";
	if (m.state === "renting" || m.state === "booting") return "Vast.ai · the card is starting";
	if (m.state === "returning") return "Vast.ai · the card is being given back";
	const back = m.idleReturnsAt ? Math.max(0, Math.round((m.idleReturnsAt - Date.now()) / 60000)) : null;
	return `Vast.ai · card on${m.card ? ` (${m.card}${m.usdHour ? `, ${usd(m.usdHour)}/h` : ""})` : ""}${back !== null && m.state === "idle" ? `, gives back in ${back} min` : ""}`;
}

/** Whether the own card is off now (the start is added once per plan). */
const ownCold = () => {
	const st = useOwn.getState().status?.machine.state ?? "off";
	return st === "off" || st === "failed" || st === "returning";
};

const balanceText = (b: Record<AiApi, Balance>) =>
	// (the APIs the app pays, and the own card when its key is in: the old ids stay in the record only for marks kept from before)
	(["wavespeed", "kie", ...(b.own?.key ? ["own"] : [])] as AiApi[])
		.map((api) => (b[api].key && b[api].empty ? emptyLine(api, b[api].empty as number) : b[api].key && b[api].usd !== null && (b[api].usd as number) <= 0 ? `${API_LABEL[api]}: EMPTY (${usd(0)}) — ${API_LABEL[api]} models blocked` : `${API_LABEL[api]} ${!b[api].key ? "no key" : b[api].usd === null ? "balance not reported" : `${usd(b[api].usd as number)}${b[api].note ? ` (${b[api].note})` : ""}`}`))
		.join(" · ");

/** A provider that can't pay for anything now: no key, refused for an empty balance lately, or a balance read at $0. */
const dry = (b: Balance) => !b.key || !!b.empty || (b.usd !== null && b.usd <= 0);
/** Whether a provider can't take a paid step now: dry, or a balance under `cost`. */
const blocked = (b: Balance, cost: number) => dry(b) || (b.usd !== null && b.usd + 1e-9 < cost);

// ───────────────────────── the gate on every paid Claude step ─────────────────────────

/**
 * Throws (nothing spent) when this step would pass the video's budget (when it has a cap) or its provider can't pay for it.
 * `other`: the same step on another provider, named in the refusal («use … instead»).
 */
export async function gate(what: string, cost: number, api: AiApi, other?: string, again = false): Promise<Budget> {
	const b = await readBudget();
	if (isCapped(b) && cost > b.left + 1e-9) {
		throw new Error(
			`Not run: ${what} costs ${usd(cost)} on ${API_LABEL[api]}, more than this video's budget has left (${usd(b.left)} of ${usd(b.budget)}). Nothing was spent. Pick a cheaper option (price_plan with model:"cheapest", shorter, lower quality) or ask the user once whether to raise the budget; if yes, price_plan {budget: <new total>} and call again.`,
		);
	}
	const bal = (await balances())[api];
	const instead = other ? ` Use ${other} instead.` : " Use a model on another provider (price_plan {kind, mode} lists them).";
	if (!bal.key) throw new Error(`Not run: there is no ${API_LABEL[api]} key.${instead} Or tell the user to add it in Gaziyav → Settings → Services.`);
	// (again:true: the user says it was topped up — one more try; a refusal marks it again, a job taken clears it)
	if (bal.empty && !again) throw new Error(`Not run: ${emptyLine(api, bal.empty)} (it refused a paid job for an empty balance; kept 15 min). Nothing was spent.${instead} Or tell the user to top it up; once they have, the same call with again:true tries it.`);
	if (bal.usd !== null && bal.usd + 1e-9 < cost) throw new Error(`Not run: ${API_LABEL[api]} has ${usd(bal.usd)} left, this costs ${usd(cost)}. Nothing was spent.${instead} Or tell the user to top it up.`);
	return b;
}

/** The providers that can't take a paid step now (no key, empty lately): models on them are passed over when picking. */
export async function blockedApis(): Promise<Set<AiApi>> {
	const b = await balances();
	return new Set((Object.keys(b) as AiApi[]).filter((api) => dry(b[api])));
}

/** After a paid step ran: what it charged, kept for this video (once per generation: `job`); the line Claude reports. */
export async function charged(what: string, cost: number, api: AiApi, job?: string): Promise<string> {
	const b = await recordSpend(what, cost, api, job);
	return `charged ${usd(cost)} on ${API_LABEL[api]} · ${budgetLine(b)}`;
}

/** A Claude call (not the user's buttons or Gaziyav AI): only then the budget applies. */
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
	/** How many reference pictures go with it (cast photos, a style): some models follow fewer, some charge per picture. */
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
	/** WaveSpeed: the model's own inputs (generate's `options` are set by these names), and its marks. */
	fields?: Array<{ name: string; role: string; type: string; required: boolean; default?: unknown; options?: Array<string | number>; min?: number; max?: number; maxItems?: number }>;
	unit?: "second" | "run";
	spicy?: boolean;
}

async function cloud<T>(path: string, body?: unknown): Promise<T> {
	const res = await fetch(`/api/cloud/${path}`, { method: body === undefined ? "GET" : "POST", headers: HEADERS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
	const j = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok || j.error) throw new Error(j.error || `HTTP ${res.status}`);
	return j;
}

const canvasAspect = () => {
	const c = EditorCore.getInstance().project.getActiveOrNull()?.settings.canvasSize;
	return c && c.width > c.height ? "16:9" : "9:16";
};

async function cloudModels(kind: "image" | "video", mode?: string, query?: string): Promise<CloudModel[]> {
	const q = [mode ? `mode=${encodeURIComponent(mode)}` : "", query ? `q=${encodeURIComponent(query)}` : ""].filter(Boolean).join("&");
	return (await cloud<{ models?: CloudModel[] }>(`models/${kind}${q ? `?${q}` : ""}`)).models ?? [];
}

/** What the server's one resolver (cloud/server.ts resolveVideoModel) says a named id means for a mode. */
export type Resolved = { id: string; note?: string } | { error: string };

/**
 * A kind's (and a video mode's) models, and the model a named id means there — generate and price_plan pick with this,
 * so a plan is generated and charged the same: an id of another mode is its family's model of this mode (said), any
 * other unknown id is refused with the mode's ids before anything is paid (B4/A20/C9).
 */
export async function cloudModelsFor(kind: "image" | "video", mode: string | undefined, named?: string): Promise<{ list: CloudModel[]; resolved?: Resolved }> {
	const m = kind === "video" ? mode || "text" : undefined;
	const q = [m ? `mode=${encodeURIComponent(m)}` : "", named && named !== "cheapest" && kind === "video" ? `model=${encodeURIComponent(named)}` : ""].filter(Boolean).join("&");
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
	/** How many of the models could do it, and whether the winner makes the length, quality and shape as asked. */
	of: number;
	exact: boolean;
}

/**
 * The cheapest of these models (one kind, one video mode, the APIs with a key) that takes the request: each model's own
 * request (`build`) is priced by the server's estimate, which also refuses what the model can't take (more pictures than
 * it follows, no last frame, a clip that is too long). The price compared is the one that would be charged, and a model
 * that makes the asked length, quality and shape exactly wins over one that would round them. price_plan and generate
 * both pick with this, so a plan priced «cheapest» is generated and charged the same.
 */
export async function cheapestOf<M extends Limited, I extends object>(kind: "image" | "video", list: M[], want: Want, build: (m: M) => I): Promise<Fit<M, I>> {
	// A mode's list is hundreds of models now: the 40 cheapest by their list price are tried, each priced from the list
	// (`live:false`: no call to the API per model); the winner then gets the API's own quote, which is the price locked.
	const listed = (m: M) => (m.usd && m.usd > 0 ? m.usd : Number.POSITIVE_INFINITY);
	const tried = await Promise.all(
		[...list].sort((a, b) => listed(a) - listed(b)).slice(0, 40).map(async (m) => {
			try {
				const input = build(m);
				return { m, input, cost: (await cloud<{ cost: number }>("estimate", { ...input, live: false })).cost, why: "" };
			} catch (error) {
				return { m, input: {} as I, cost: Number.NaN, why: (error as Error).message };
			}
		}),
	);
	// A model without a known price (0) never wins «cheapest».
	const fits = tried.filter((t) => Number.isFinite(t.cost) && t.cost > 0);
	if (!fits.length) throw new Error(`no ${kind} model takes these inputs${tried.find((t) => t.why)?.why ? ` (${tried.find((t) => t.why)?.why})` : ""}`);
	const asked = (m: M) => {
		const d = m.limits?.supported_durations_seconds ?? [];
		const q = m.limits?.supported_qualities ?? [];
		const a = m.limits?.supported_aspect_ratios ?? [];
		return (kind !== "video" || !want.duration || !d.length || d.includes(want.duration)) && (!want.quality || !q.length || q.includes(want.quality)) && (!want.aspect || !a.length || a.includes(want.aspect));
	};
	const exact = fits.filter((t) => asked(t.m));
	const best = (exact.length ? exact : fits).reduce((a, b) => (b.cost < a.cost ? b : a));
	const cost = await cloud<{ cost: number }>("estimate", best.input).then((r) => (r.cost > 0 ? r.cost : best.cost), () => best.cost);
	return { model: best.m, cost, input: best.input, of: fits.length, exact: exact.length > 0 };
}

/** A planned step's request for one model, priced before anything is uploaded (the inputs as counts). */
function planInput(kind: "image" | "video", m: CloudModel, it: PlanItem): Record<string, unknown> {
	const durations = m.limits?.supported_durations_seconds ?? [];
	const want = Number(it.duration) || 5;
	const duration = durations.length ? durations.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : want;
	const aspect = it.aspect || canvasAspect();
	const mode = kind === "video" && it.mode && it.mode !== "text" ? it.mode : undefined;
	const refs = Math.max(0, Math.round(Number(it.refs) || 0));
	const input: Record<string, unknown> = { kind, prompt: "price", model: m.id };
	if (kind === "video") {
		input.duration_seconds = duration;
		if (mode) input.mode = mode;
		if (it.audio !== undefined) input.generate_audio = it.audio;
		// What the mode needs, without uploading it: the start (and last) frame, the pictures, the clip's or sound's length.
		if (mode === "image" || mode === "frames") input.reference_count = 1;
		if (mode === "frames") input.end_image_asset_ids = ["planned"];
		if (mode === "reference") input.reference_count = Math.max(1, refs);
		if (mode === "motion" || mode === "avatar") input.image_asset_ids = ["planned"];
		if (mode === "motion" || mode === "edit" || mode === "extend") input.reference_video_duration_seconds = want;
		if (mode === "avatar") input.reference_audio_duration_seconds = want;
	} else if (refs) input.reference_count = refs;
	if (m.limits?.supported_aspect_ratios?.includes(aspect)) input.aspect_ratio = aspect;
	const q = m.limits?.supported_qualities ?? [];
	if (it.quality && q.includes(it.quality)) input.quality = it.quality;
	else if (q.length) input.quality = q[0];
	return input;
}

/** One plan's own card start: added once, to the first own item, while the machine is off. */
type PlanState = { ownStarted: boolean };

async function priceCloud(it: PlanItem, n: number, plan: PlanState = { ownStarted: false }): Promise<Priced> {
	const kind = it.kind as "image" | "video";
	const { list, resolved } = await cloudModelsFor(kind, kind === "video" ? it.mode : undefined, it.model);
	if (!list.length) return { line: `${kind}: no model${it.mode && it.mode !== "text" ? ` does "${it.mode}"` : ""} (add a WaveSpeed or kie.ai key in Settings → Services)`, each: 0, total: 0, api: null, error: "no model" };
	let picks = list;
	let note = "";
	if (it.model && it.model !== "cheapest") {
		if (!resolved || "error" in resolved) return { line: `${kind}: ${resolved && "error" in resolved ? resolved.error : `no model "${it.model}"`}`, each: 0, total: 0, api: null, error: "unknown model" };
		const m = list.find((x) => x.id === resolved.id);
		if (!m) return { line: `${kind}: no model "${it.model}" (price_plan {kind:"${kind}"${it.mode ? `, mode:"${it.mode}"` : ""}} lists them)`, each: 0, total: 0, api: null, error: "unknown model" };
		picks = [m];
		note = resolved.note ? ` (${resolved.note})` : "";
	} else {
		// Not on a provider that can't pay now (no key, empty lately): the cheapest of the rest; no model named: the default.
		const off = await blockedApis();
		const open = list.filter((x) => !off.has((x.api ?? "wavespeed") as AiApi));
		const pool = open.length ? open : list;
		const d = !it.model ? pool.find((x) => (x as CloudModel & { default?: boolean }).default) : undefined;
		picks = d ? [d] : pool;
	}
	let fit: Fit<CloudModel, Record<string, unknown>>;
	try {
		fit = await cheapestOf(kind, picks, { duration: kind === "video" ? Number(it.duration) || 5 : undefined, quality: it.quality, aspect: it.aspect || canvasAspect() }, (m) => ({ ...planInput(kind, m, it), plan_count: n, ...(plan.ownStarted ? { plan_warm: true } : {}) }));
	} catch (error) {
		return { line: `${kind}: can't price (${(error as Error).message})`, each: 0, total: 0, api: null, error: (error as Error).message };
	}
	const api = (fit.model.api ?? "wavespeed") as AiApi;
	const made = fit.input.duration_seconds ?? it.duration ?? 5;
	const what = kind === "video" ? `${made} s${fit.input.quality ? ` ${fit.input.quality}` : ""}${it.mode && it.mode !== "text" ? ` from ${it.mode}` : ""}` : `picture${it.refs ? ` with ${it.refs} reference${it.refs === 1 ? "" : "s"}` : ""}`;
	const which = picks.length > 1 ? ` · the cheapest of ${fit.of} that take it${fit.exact ? "" : " (none makes it exactly as asked: the nearest)"}` : "";
	if (api === "own") {
		// the own card: the card's time per result, and the start once per plan while the machine is off (§11)
		const q = await cloud<{ cost: number; own?: { run: number; start: number; tail: number; cold: boolean; firstSeconds: number; eachSeconds: number } }>("estimate", { ...fit.input, plan_count: n, ...(plan.ownStarted ? { plan_warm: true } : {}) }).catch(() => null);
		const o = q?.own;
		const once = o && o.start + o.tail > 0 ? o.start + o.tail : 0;
		if (once > 0) plan.ownStarted = true;
		const each = o ? o.run : fit.cost;
		const total = each * n + once;
		// the own card is paid by its time (the owner, 28.11: no price per result anywhere): the time only; the money stays
		// in Settings (rate, spend) — the totals here are internal
		const start = once > 0 && o ? ` (+ the card's start and the model's download the first time: the first result in ≈ ${waitText(o.firstSeconds)})` : "";
		return { line: `${kind} ×${n} · ${fit.model.title} [${fit.model.id}] (${API_LABEL.own}) · ${what} · ≈ ${waitText(o?.eachSeconds ?? 0)} each on the card, paid by the card's time${start}${which}${note}`, each: total / n, total, api, model: fit.model.id };
	}
	return { line: `${kind} ×${n} · ${fit.model.title} [${fit.model.id}] (${API_LABEL[api]}) · ${what} · ${usd(fit.cost)} each${which}${note}`, each: fit.cost, total: fit.cost * n, api, model: fit.model.id };
}

function choose(task: FalTask, it: PlanItem, amount: number): FalModel | null {
	const s = useFal.getState().status;
	if (it.model && it.model !== "cheapest") return falModel(it.model) ?? null;
	// (lipsync with no model named: the one the pipeline will really run — this project's pick, else Settings → Services)
	if (!it.model && task === "lipsync") return falModel(studioLipsyncModel(projectId()).id) ?? chosenModel(task, s?.choices, keysOf(s));
	const fits = (m: FalModel) => (m.maxSeconds === undefined || amount <= m.maxSeconds) && (m.minSeconds === undefined || amount >= m.minSeconds);
	if (it.model === "cheapest") {
		// the cheapest of the job's service only (Settings → Services, or this project's pick)
		const list = serviceModelsNow(task).filter(fits);
		return list.sort((a, b) => price(a, amount, unitPrice(a)) - price(b, amount, unitPrice(b)))[0] ?? null;
	}
	return chosenModel(task, s?.choices, keysOf(s));
}

/** A speech model's platform in a price row: whose voices it speaks, how many are ready, and what adding one's own costs. */
function voiceNote(m: FalModel): string {
	const platform = platformOf(m.id);
	if (!platform) return "";
	const add = platform.clone ? (platform.clone.usd > 0 ? `, own voice ${usd(platform.clone.usd)} once` : ", own voice free") : ", no own voices";
	return ` · ${platform.title} voices (${platform.voices.length} ready${add})`;
}

/** A table row on the own card (voice, lipsync): its start once per plan while the machine is off (the host layer's figure is the server's; this is the fallback). */
function ownStartOnce(m: FalModel, plan: PlanState): number {
	if (apiOf(m) !== "own" || plan.ownStarted || !ownCold()) return 0;
	const row = OWN_TABLE_SECONDS[m.id];
	plan.ownStarted = true;
	const rate = FALLBACK_RATE[row?.cls ?? "fast"];
	const idle = useOwn.getState().status?.prefs.idleMinutes ?? 5;
	return fallbackStart(row?.downloadGb ?? 20, rate).usd + (idle * rate) / 60;
}

function priceTable(it: PlanItem, n: number, plan: PlanState = { ownStarted: false }): Priced {
	const chars = Math.max(1, Math.round(Number(it.chars) || 300));
	const seconds = Math.max(1, Number(it.duration) || (it.chars ? chars / 15 : 10));
	if (it.kind === "voice") {
		const m = choose("tts", it, chars);
		// only a speech model of a voice platform speaks (Qwen3 TTS, MiniMax, ElevenLabs on WaveSpeed)
		if (!m || m.task !== "tts" || !platformOf(m.id)) return { line: `voice: no speech model "${it.model}"`, each: 0, total: 0, api: null, error: "unknown model" };
		// by characters, the platform's minimum charge included (the table the server bills by)
		const each = speechUsd(m, chars, unitPrice(m));
		const once = ownStartOnce(m, plan);
		return { line: `voice ×${n} · ${m.title} (${API_LABEL[apiOf(m)]}) · ${chars} characters · ${apiOf(m) === "own" ? "≈ " : ""}${usd(each)} each${once ? ` (+ the start once ≈ ${usd(once)})` : ""}`, each: each + once / n, total: each * n + once, api: apiOf(m), model: m.id };
	}
	// a kind this table doesn't price (an old call's "face_swap": the tool was removed) is said, not priced as lipsync
	if (it.kind !== "lipsync") return { line: `${String(it.kind)}: not a kind of price_plan (image, video, voice, lipsync)`, each: 0, total: 0, api: null, error: "unknown kind" };
	const lip = choose("lipsync", it, seconds + LIPSYNC_TAIL_SECONDS);
	if (!lip) return { line: `lipsync: no model "${it.model}"`, each: 0, total: 0, api: null, error: "unknown model" };
	const lipUsd = price(lip, seconds + LIPSYNC_TAIL_SECONDS, unitPrice(lip));
	// New words: spoken first by a voice of the speech model in use (its price by characters; nothing is cloned).
	const s = useFal.getState().status;
	const tts = chosenModel("tts", s?.choices, keysOf(s));
	const voiceUsd = it.chars ? speechUsd(tts, chars, unitPrice(tts)) : 0;
	const each = lipUsd + voiceUsd;
	const once = ownStartOnce(lip, plan);
	return { line: `lipsync ×${n} · ${lip.title} (${API_LABEL[apiOf(lip)]}) · ${Math.round(seconds)} s${it.chars ? ` + the voice ${usd(voiceUsd)}` : ""} · ${apiOf(lip) === "own" ? "≈ " : ""}${usd(each)} each${once ? ` (+ the start once ≈ ${usd(once)})` : ""}`, each: each + once / n, total: each * n + once, api: apiOf(lip), model: lip.id };
}

/** price_plan: every item priced, the total against the budget, the balances; `budget` saves the user's budget first. */
export async function pricePlan(args: Record<string, unknown>): Promise<string> {
	if (args.budget !== undefined) {
		const v = Number(args.budget);
		if (!Number.isFinite(v) || v < 0) throw new Error("budget: a number of US dollars, e.g. 5.");
		await saveBudget(v);
	}
	const items = (Array.isArray(args.items) ? args.items : []) as PlanItem[];
	const [b, bal] = await Promise.all([readBudget(), balances()]);
	if (!items.length) {
		if (!args.kind) return `Spent: ${budgetLine(b)}.\nBalances: ${balanceText(bal)}.${args.budget !== undefined ? "" : "\nGive items to price a plan, or kind (and mode) to list the models with prices."}`;
		return `${await modelList(String(args.kind), typeof args.mode === "string" ? args.mode : undefined, typeof args.query === "string" ? args.query : undefined, typeof args.model === "string" ? args.model : undefined)}\nBudget: ${budgetLine(b)}.\nBalances: ${balanceText(bal)}.`;
	}
	await Promise.all([useFal.getState().refresh(), useServices.getState().load()]);
	const priced: Priced[] = [];
	// (the own card's start is added once per plan, to its first own item, while the machine is off)
	const plan: PlanState = { ownStarted: false };
	for (const it of items.slice(0, 40)) {
		const n = Math.max(1, Math.min(50, Math.round(Number(it.count) || 1)));
		try {
			priced.push(it.kind === "image" || it.kind === "video" ? await priceCloud(it, n, plan) : priceTable(it, n, plan));
		} catch (error) {
			priced.push({ line: `${it.kind}: can't price (${(error as Error).message})`, each: 0, total: 0, api: null, error: (error as Error).message });
		}
	}
	const total = priced.reduce((sum, p) => sum + p.total, 0);
	const byApi: Partial<Record<AiApi, number>> = {};
	for (const p of priced) if (p.api && p.total) byApi[p.api] = (byApi[p.api] ?? 0) + p.total;
	const short = (Object.keys(byApi) as AiApi[]).filter((api) => blocked(bal[api], byApi[api] ?? 0));
	const capped = isCapped(b);
	const over = capped && total > b.left + 1e-9;
	const fits = !over && !short.length && !priced.some((p) => p.error);
	const lines = priced.map((p, i) => `${i + 1}. ${p.line}${p.total && p.total !== p.each ? ` = ${usd(p.total)}` : ""}`);
	lines.push(`Total ${usd(total)} · ${budgetLine(b)}.`);
	lines.push(
		fits
			? capped
				? `Fits: ${usd(b.left - total)} would be left. Go ahead; each paid call says what it charged.`
				: "The balances cover it. Go ahead; each paid call says what it charged."
			: over
				? `Over the budget by ${usd(total - b.left)}: use free sources (library, motion layers, web images, the user's media) or cheaper items (model:"cheapest", shorter, lower quality); or ask the user once to raise the budget (price_plan {budget}).`
				: short.length
					? `Can't pay on ${short.map((a) => (bal[a].empty ? emptyLine(a, bal[a].empty as number) : !bal[a].key ? `${API_LABEL[a]} (no key)` : `${API_LABEL[a]} (balance ${usd(bal[a].usd as number)})`)).join("; ")}: pick models on another provider (model:"cheapest" passes over it), or the user tops it up.`
					: "Some items can't be priced: fix them (see above).",
	);
	lines.push(`Balances: ${balanceText(bal)}.`);
	return lines.join("\n");
}

/** A WaveSpeed model's own inputs in a line: «prompt*, image*, last_image, duration 4–15, resolution 480p|720p, seed». */
export function inputsLine(fields: NonNullable<CloudModel["fields"]>): string {
	return fields
		.map((f) => {
			const range = f.options?.length ? ` ${f.options.join("|")}` : f.min !== undefined && f.max !== undefined ? ` ${f.min}–${f.max}` : f.type === "boolean" ? ` true|false` : f.maxItems ? ` (up to ${f.maxItems})` : "";
			return `${f.name}${f.required ? "*" : ""}${range}${f.default !== undefined && typeof f.default !== "object" ? ` [${String(f.default)}]` : ""}`;
		})
		.join(", ");
}

/** How many rows of a list one answer prints (a mode has hundreds of models; `query` narrows it). */
const LIST_ROWS = 40;

/**
 * « on WaveSpeed (the service chosen for this job: Settings → Services, or this project)» — a list names only one
 * service's models (WISHES 122); WaveSpeed out of money says that the runs go to kie.ai.
 */
function serviceLine(task: FalTask | "image" | "video"): string {
	const service = jobServiceNow(task as FalTask);
	const row = useServices.getState().state?.jobs?.find((r) => r.id === task);
	const moved = row?.moved === "kie" ? "; WaveSpeed is out of money: runs go to kie.ai's nearest model" : "";
	return service ? ` on ${SERVICE_NAMES[service] ?? service} (the service chosen for this job in Settings → Services or this project; only its models are listed${moved})` : "";
}

/** The models of a kind (a video mode's) with their prices, cheapest first (what the pickers show). */
async function modelList(kind: string, mode?: string, query?: string, model?: string): Promise<string> {
	await useServices.getState().load();
	if (kind === "image" || kind === "video") {
		const m = kind === "video" ? mode || "text" : undefined;
		const list = await cloudModels(kind, m, query);
		const on = serviceLine(kind);
		// One model named: its own inputs (generate {options} sets them by these names; files go by from / end / refs / clip / sound).
		const one = model ? list.find((x) => x.id === model) : undefined;
		if (model && !one) return `No ${kind}${m ? ` ${m}-mode` : ""} model "${model}" (price_plan {kind:"${kind}"${m ? `, mode:"${m}"` : ""}} lists them).`;
		if (one) return `${one.id} · ${one.title} (${API_LABEL[(one.api ?? "wavespeed") as AiApi]}) ${one.api === "own" ? ownTimeNote(one).trim() : `${one.usd ? usd(one.usd) : "?"}${kind === "video" ? "/s" : ""}`}${one.fields?.length ? `\ntakes (* = needed; [x] = its default): ${inputsLine(one.fields)}\nSettings other than prompt, duration, aspect, quality, seed, negative and audio go in generate {options:{name: value}}.` : ""}`;
		const row = (x: CloudModel) =>
			`- ${x.id} · ${x.title} (${API_LABEL[(x.api ?? "wavespeed") as AiApi]}) ${x.api === "own" ? ownTimeNote(x).trim() : x.usd ? usd(x.usd) : "?"}${kind === "video" && x.limits?.supported_durations_seconds?.length ? ` · ${x.limits.supported_durations_seconds.length > 6 ? `${Math.min(...x.limits.supported_durations_seconds)}–${Math.max(...x.limits.supported_durations_seconds)}` : x.limits.supported_durations_seconds.join("/")} s` : ""}${x.limits?.supported_qualities?.length ? ` · ${x.limits.supported_qualities.join("/")}` : ""}${x.spicy ? " · uncensored" : ""}${(x as CloudModel & { default?: boolean }).default ? " · default" : ""}`;
		const more = list.length > LIST_ROWS ? `\n… ${list.length - LIST_ROWS} more: price_plan {kind:"${kind}"${m ? `, mode:"${m}"` : ""}, query:"<words of a name>"} narrows the list; price_plan {kind, ${m ? "mode, " : ""}model:"<id>"} prints a model's own inputs.` : "";
		return `${kind}${m ? ` ${m}-mode` : ""} models${query ? ` matching "${query}"` : ""}${on} (${list.length}, cheapest first; price per ${kind === "video" ? "second at the model's start settings" : "picture"}${kind === "video" ? "; other modes: price_plan {kind:\"video\", mode}" : ""}):\n${list.slice(0, LIST_ROWS).map(row).join("\n")}${more}`;
	}
	const task: FalTask = kind === "voice" ? "tts" : "lipsync";
	const s = useFal.getState().status ?? (await useFal.getState().refresh());
	const pick = chosenModel(task, s?.choices, keysOf(s));
	return `${kind} models${serviceLine(task)} (cheapest first):\n${serviceModelsNow(task)
		.map((m) => `- ${m.id} · ${m.title} (${API_LABEL[apiOf(m)]}) ${apiOf(m) === "own" ? "≈ " : ""}${usd(unitPrice(m))}/${m.unit}${kind === "voice" ? voiceNote(m) : ""}${m.id === pick.id ? " · in use" : ""}`)
		.join("\n")}${kind === "voice" ? "\n(generate kind:voice speaks through the one in use, or through model:\"<id>\" for one call; paid by characters. A model speaks only its own platform's voices — find_content {kind:\"voice\"} lists those of the one in use. A voice of the user's own is added by the user in the app (＋ Add voice), never by a call here.)" : kind === "lipsync" ? "\n(generate kind:lipsync takes model: one of these ids or \"cheapest\"; without it the one in use runs.)" : ""}`;
}

/** An own-card row's time on the card (the price is that time × the card's rate, with the start while it is off). */
function ownTimeNote(x: unknown): string {
	const o = (x as { own?: { eachSeconds?: unknown; firstSeconds?: unknown; cold?: unknown } }).own;
	if (!o) return " (by the card's time)";
	const each = typeof o.eachSeconds === "number" ? Math.round(o.eachSeconds) : null;
	const first = typeof o.firstSeconds === "number" ? Math.round(o.firstSeconds) : null;
	return ` (by the card's time${each ? `: ≈ ${each} s each` : ""}${o.cold === true && first ? `, the first in ≈ ${Math.max(1, Math.round(first / 60))} min while the card starts` : ""})`;
}
