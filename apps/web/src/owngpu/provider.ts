// The provider «own» (docs/OWN-GPU.md §3, docs/maps-1127/owngpu-app.md §3): the same interface as WaveSpeed's and
// kie.ai's, so every caller (the Generate windows, voice, lipsync, Claude) speaks to the user's own rented card the way
// it speaks to a paid API. Three things it does that they do not:
//  1. lazy uploads — upload() hashes the file and returns its handle at once (`file:<sha256>`); the bytes travel inside
//     run(), after the machine is ready, and a file the machine already has is never sent twice;
//  2. its own clock — the model's time limit starts when the worker says «running», never while a card is rented or
//     models load (that has package A's start limit); a machine lost mid-job starts the job again on the next one, once;
//  3. real progress and a real cancel — the worker's step share, and DELETE of the job on abort.
// The machine itself (renting, the lease, idle return, the sweep, pinned TLS) is package A's (`@/owngpu`, §8).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as machineApi from "@/owngpu";
import { vastKey } from "@/owngpu/host/key";
import type { Answer, Output, Provider } from "@/ai/provider";
import type { RunOptions } from "@/fal/server";
import type { FalTask } from "@/fal/models";
import { supportDir } from "@/platform/paths";
import { CancelledError, StudioError, throwIfAborted } from "@/studio/server/errors";
import { OWN_CLONE, OWN_TTS } from "@/wavespeed/voice-platforms";
import { wsDefaults, wsSeconds, type WsValues } from "@/wavespeed/schema";
import {
	type CardClass,
	classFor,
	classOrder,
	extendBase,
	isOwnId,
	loadSecondsOf,
	OWN_TABLE_SECONDS,
	type OwnGen,
	type OwnMeta,
	ownGenModel,
	ownModelsFor,
	ownSeconds,
	setLiveOwnRows,
	setOwnOnOffer,
} from "./catalog";
import { serviceKey } from "@/studio/server/providers/services";
import { W } from "./machine/guards";
import { ramNeedGb, slowOn, unitSecondsOn } from "./speed";
import { CARD_WORDS, cardWords } from "./words";

/** The user's own Hugging Face key is in (Settings → Services); tests may say so with GZ_OWN_TEST_HF=1. */
/** The day cap's sentence (guards.ts W.dayCap, the same words). */
const dayCapWords = (cap: number) => W.dayCap(cap);
const hfKeyHere = () => !!serviceKey("huggingface") || (process.env.STUDIO_TEST === "1" && process.env.GZ_OWN_TEST_HF === "1");
import { FALLBACK_RATE, fallbackStart, jobUsd, type MachineState, type OwnPrice, ownPrice, type RingPlan, ringPlan, StartRing } from "./price";

// ───────────────────────── package A's API, as §8 names it ─────────────────────────

type MachineView = {
	state: MachineState;
	stage?: string;
	percent?: number;
	card?: string;
	usdHour?: number;
	since?: number;
	sessionUsd?: number;
	idleReturnsAt?: number;
	words?: string;
};
type OwnPrefs = { card: "auto" | CardClass; hosts: "datacenter" | "verified"; idleMinutes: 2 | 5 | 10 | 20; dayCapUsd: number };
/**
 * What this package needs from `@/owngpu` beyond §8's list (contract additions, named in the report): whether the Vast
 * key is in, the balance, and this install's measured seconds of a model. Read through this type so the provider works
 * (with its fallbacks) whatever of them exists.
 */
type Extras = {
	hasKey?: () => boolean;
	balance?: (fresh?: boolean) => Promise<{ ok: boolean; usd?: number; words?: string } | null>;
	measuredSeconds?: (model: string, cls: CardClass) => number | null;
	myMachine?: () => { card?: string } | null;
};
const A = machineApi as unknown as typeof machineApi & Extras;

const view = (): MachineView => {
	try {
		return A.machine() as MachineView;
	} catch {
		return { state: "off" };
	}
};
const prefsNow = (): OwnPrefs => {
	try {
		return A.prefs() as OwnPrefs;
	} catch {
		return { card: "auto", hosts: "verified", idleMinutes: 5, dayCapUsd: 0 };
	}
};

/** The Vast key is in: the own card is on offer. */
export function hasOwnKey(): boolean {
	let on = false;
	try {
		on = A.hasKey ? A.hasKey() === true : !!vastKey();
	} catch {}
	setOwnOnOffer(on);
	return on;
}

/** What the Vast account has left, in US dollars (null: no key, or it didn't say). */
export async function ownBalance(): Promise<number | null> {
	if (!hasOwnKey()) return null;
	try {
		const r = await A.balance?.();
		return r?.ok && typeof r.usd === "number" ? r.usd : null;
	} catch {
		return null;
	}
}

export const ownMachine = view;

/** «My machine» is the own card now (§14.2): nothing is rented, the card's time costs nothing. */
export function onMyMachine(): boolean {
	try {
		return !!A.myMachine?.();
	} catch {
		return false;
	}
}

// ───────────────────────── the words (§12; their Russian is in i18n/ru-1127-owngpu.ts) ─────────────────────────

/** The job card's line when the host died mid-job and the job runs again on another card. */
export const LOST_LINE = "The card was lost; started again on another one";
export const SENDING_LINE = "Sending the files to the card";
export const WAITING_LINE = "Waiting for the card";
export const LOADING_LINE = "Loading the model";
/** Said once when the model starts making it: a window that shows its run by stage lines ends its start ring here. */
export const MAKING_LINE = "Making it on the card";

// ───────────────────────── files: handles now, bytes later ─────────────────────────

type Handles = { __gaziyavOwnFiles?: Map<string, string>; __gaziyavOwnHash?: Map<string, string> };
const hg = globalThis as Handles;
/** sha256 → the file on this Mac. */
const files = (hg.__gaziyavOwnFiles ??= new Map());
/** path|size|mtime → sha256 (a file is hashed once). */
const hashed = (hg.__gaziyavOwnHash ??= new Map());

async function sha256Of(file: string, signal?: AbortSignal): Promise<string> {
	const st = fs.statSync(file);
	const mark = `${file}|${st.size}|${st.mtimeMs}`;
	const hit = hashed.get(mark);
	if (hit) return hit;
	const h = crypto.createHash("sha256");
	await new Promise<void>((resolve, reject) => {
		const s = fs.createReadStream(file);
		const stop = () => s.destroy(new CancelledError());
		signal?.addEventListener("abort", stop, { once: true });
		s.on("data", (b) => h.update(b));
		s.on("error", reject);
		s.on("end", () => {
			signal?.removeEventListener("abort", stop);
			resolve();
		});
	});
	const sha = h.digest("hex");
	hashed.set(mark, sha);
	return sha;
}

/**
 * A clip for a lipsync on the card: 25 fps, H.264, the short side at most `short` px (never upscaled), the sound kept;
 * made once per source and size (the same clip pressed again reuses it). Its width and height as written.
 */
async function lipClip(file: string, short: number, signal?: AbortSignal): Promise<{ path: string; width: number; height: number }> {
	const { probe } = await import("@/studio/server/media");
	const { findTool, run } = await import("@/studio/server/tools");
	const p = await probe(file, signal);
	const s = Math.min(p.width || short, p.height || short);
	const k = s > short ? short / s : 1;
	const w = Math.max(2, Math.round(((p.width || short) * k) / 2) * 2);
	const h = Math.max(2, Math.round(((p.height || short) * k) / 2) * 2);
	const sha = await sha256Of(file, signal);
	const dir = path.join(os.tmpdir(), "gz-lip-clips");
	fs.mkdirSync(dir, { recursive: true });
	const out = path.join(dir, `${sha.slice(0, 24)}-${w}x${h}.mp4`);
	if (!fs.existsSync(out)) {
		const tmp = `${out}.${process.pid}.mp4`;
		const r = await run(
			findTool("ffmpeg"),
			["-y", "-v", "error", "-i", file, "-vf", `scale=${w}:${h}:flags=lanczos,fps=25,format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", tmp],
			{ timeout: 900, signal },
		);
		if (r.status !== 0 || !fs.existsSync(tmp)) throw new StudioError("The clip could not be prepared for the card. Try another clip.");
		fs.renameSync(tmp, out);
	}
	return { path: out, width: w, height: h };
}

/** A file → its handle at once (nothing is sent: the machine may not exist yet). */
export async function uploadToOwn(file: string, signal?: AbortSignal): Promise<string> {
	throwIfAborted(signal);
	if (!fs.existsSync(file)) throw new StudioError("A file for this job is no longer on this Mac. Pick it again.");
	const sha = await sha256Of(file, signal);
	files.set(sha, file);
	return `file:${sha}`;
}

const HANDLE = /^file:([0-9a-f]{64})$/;
function handlesIn(v: unknown, out = new Set<string>()): Set<string> {
	if (typeof v === "string") {
		const m = HANDLE.exec(v);
		if (m) out.add(m[1]);
	} else if (Array.isArray(v)) for (const x of v) handlesIn(x, out);
	else if (v && typeof v === "object") for (const x of Object.values(v)) handlesIn(x, out);
	return out;
}

// ───────────────────────── the request in the worker's names (§9) ─────────────────────────

/**
 * The request builders the app already has send WaveSpeed's names, and the worker takes the same ones (§9). Two
 * tolerances keep the table-driven paths working whatever builder they used: a speech line with `voice_id` (the generic
 * builder) speaks with `voice`, and a voice given as a sample handle goes to the voice-from-a-sample model; a lipsync
 * with `video_url` / `audio_url` (the old fal names) sends `video` / `audio`.
 */
export function workerRequest(endpoint: string, input: Record<string, unknown>): { model: string; input: Record<string, unknown> } {
	const out: Record<string, unknown> = { ...input };
	if (typeof out.video_url === "string" && out.video === undefined) {
		out.video = out.video_url;
		delete out.video_url;
	}
	if (typeof out.audio_url === "string" && out.audio === undefined) {
		out.audio = out.audio_url;
		delete out.audio_url;
	}
	// Fish Drama 3 (wish 164): a voice of «Мои голоса» is its sample
	if (endpoint === "own/fish-drama3-clone" && typeof out.voice === "string" && HANDLE.test(out.voice)) {
		const { voice, ...rest } = out;
		return { model: endpoint, input: { ...rest, audio: voice } };
	}
	// Chatterbox Multilingual: a voice of «Мои голоса» (a sample handle) goes to its voice-from-a-sample row
	if (endpoint === "own/chatterbox-mtl" && typeof out.voice === "string" && HANDLE.test(out.voice)) {
		const { voice, ...rest } = out;
		return { model: "own/chatterbox-mtl-clone", input: { ...rest, audio: voice } };
	}
	if (endpoint === OWN_TTS) {
		if (typeof out.voice_id === "string" && out.voice === undefined) {
			out.voice = out.voice_id;
			delete out.voice_id;
		}
		if (typeof out.voice === "string" && HANDLE.test(out.voice)) {
			const { voice, ...rest } = out;
			return { model: OWN_CLONE, input: { ...rest, audio: voice } };
		}
	}
	return { model: endpoint, input: out };
}

// ───────────────────────── what a model needs on the card ─────────────────────────

export interface OwnNeed {
	model: string;
	cls: CardClass;
	packs: string[];
	downloadGb: number;
	/** The model's load once its packs are there (the ring's last stage, package A's `need.loadSeconds`). */
	loadSeconds: number;
	/** Lighter classes it also runs on (tried when no card of `cls` is free under its ceiling). */
	also?: CardClass[];
	/** Its packs on each class (the card that is on decides which build is loaded). */
	packsBy?: Partial<Record<CardClass, { packs: string[]; downloadGb: number }>>;
	/** Wish 163: the classes to start, cheapest first, and what a card must have (see MachineNeed). */
	order?: CardClass[];
	fit?: { minVramGb?: number; ramGbAt?: (vramGb: number) => number; slowOn?: (card: string, vramGb: number) => boolean };
}

/** What a card must have for a model (wish 163): memory for a backend that cannot stream, the RAM it streams from, a sensible time. */
export function fitOf(meta: OwnMeta): NonNullable<OwnNeed["fit"]> {
	return {
		...(meta.minVramGb ? { minVramGb: meta.minVramGb } : {}),
		...(meta.ramGb ? { ramGbAt: (vramGb: number) => ramNeedGb(meta, vramGb) } : {}),
		slowOn: (card: string, vramGb: number) => slowOn(meta, card, vramGb),
	};
}

/** The class, packs and download of a model (a generator row of the catalog, or a table row of voice / lipsync). */
export function needOf(model: string): OwnNeed {
	const gen = ownGenModel(model);
	const asked = prefsNow().card;
	if (gen) {
		const cls = classFor(gen.meta, asked);
		const packsBy: OwnNeed["packsBy"] = {};
		for (const c of gen.meta.classes) packsBy[c] = { packs: gen.meta.packs[c] ?? [], downloadGb: gen.meta.downloadGb[c] ?? 0 };
		// wish 163 («вставил API — творишь за копейки»): every class has the same flagship files; «Auto» starts the cheapest
		// class whose card runs it in a sensible time, then the larger ones; a picked card is taken as picked
		const order = asked === "auto" ? classOrder(gen.meta) : [cls];
		const also = order.filter((c) => c !== cls);
		return {
			model,
			cls,
			packs: gen.meta.packs[cls] ?? [],
			downloadGb: gen.meta.downloadGb[cls] ?? 0,
			loadSeconds: loadSecondsOf(gen.meta),
			packsBy,
			order,
			fit: fitOf(gen.meta),
			...(also.length ? { also } : {}),
		};
	}
	const row = OWN_TABLE_SECONDS[model];
	if (row) return { model, cls: row.cls, packs: row.packs, downloadGb: row.downloadGb, loadSeconds: row.loadSeconds };
	throw new StudioError(`There is no model «${model}» on the own card.`);
}

/**
 * The card's rate now: the machine's when it exists, else the rate of the offer the host layer would take (its
 * startEstimate may say it, `usdHour`: a contract addition), else the class's median.
 */
function rateFor(cls: CardClass, downloadGb = 0): number {
	if (onMyMachine()) return 0;
	const m = view();
	if (m.usdHour && m.usdHour > 0 && m.state !== "off" && m.state !== "failed") return m.usdHour;
	try {
		const e = A.startEstimate({ cls, downloadGb }) as { usdHour?: number } | null;
		if (e?.usdHour && e.usdHour > 0) return e.usdHour;
	} catch {}
	return FALLBACK_RATE[cls];
}

/** What starting a machine for this need costs and takes (the host layer's estimate from the last offers, else the fallback). */
function startFor(need: OwnNeed): { seconds: number; usd: number } {
	try {
		const e = A.startEstimate({ cls: need.cls, downloadGb: need.downloadGb });
		if (e && e.seconds > 0) return { seconds: e.seconds, usd: e.usd };
	} catch {}
	return fallbackStart(need.downloadGb, rateFor(need.cls, need.downloadGb));
}

/**
 * The price of a request now (§11): its seconds on the card × the rate, with the start and the idle tail while the
 * machine is off. `count`: the results one plan makes on this start; `warm`: the plan already counted the start.
 */
export function ownQuote(
	o: OwnGen,
	values: WsValues,
	mediaSeconds?: number,
	plan: { count?: number; warm?: boolean } = {},
): OwnPrice & { usdHour: number; cls: CardClass; card?: string; slow?: boolean } {
	const need = needOf(o.ws.id);
	const measured = (() => {
		try {
			return A.measuredSeconds?.(o.ws.id, need.cls) ?? null;
		} catch {
			return null;
		}
	})();
	const usdHour = rateFor(need.cls, need.downloadGb);
	const m = view();
	// the time on THAT card (wish 163: «на 4090 ≈ N мин»): the class's figure scaled by the card's speed and the streaming
	const card = (() => {
		try {
			return (
				(A as { cardFor?: (c: CardClass, slow?: (card: string, v: number) => boolean) => { card: string; vramGb: number } | null }).cardFor?.(
					need.cls,
					need.fit?.slowOn,
				) ?? null
			);
		} catch {
			return null;
		}
	})();
	const ref = o.meta.seconds[need.cls]?.base;
	const onCardS = card && ref ? unitSecondsOn(o.meta, card.card, card.vramGb) : undefined;
	const scale = onCardS && ref ? onCardS / ref : 1;
	const p = ownPrice({
		runSeconds: ownSeconds(o, need.cls, values, mediaSeconds, measured) * scale,
		usdHour,
		state: m.state,
		start: startFor(need),
		idleMinutes: prefsNow().idleMinutes,
		count: plan.count,
		warm: plan.warm,
		since: m.since,
	});
	return { ...withLoad(p, need), usdHour, cls: need.cls, ...(card ? { card: card.card, slow: slowOn(o.meta, card.card, card.vramGb) } : {}) };
}

/**
 * The card is on but this model is not on it yet: the first result waits for its download too (said once as «+ the model
 * loads»); a model already on the card says its own time only.
 */
function withLoad<T extends OwnPrice>(p: T, need: OwnNeed): T {
	let on: { up: boolean; cls?: CardClass; packs: string[]; mbps?: number } | null = null;
	try {
		on = (A as { onCard?: () => { up: boolean; cls?: CardClass; packs: string[]; mbps?: number } }).onCard?.() ?? null;
	} catch {}
	if (!on?.up || p.cold) return p;
	const by = on.cls ? need.packsBy?.[on.cls] : undefined;
	const packs = by?.packs ?? need.packs;
	const missing = packs.filter((x) => !on?.packs.includes(x));
	if (!missing.length) return p;
	const gb = by?.downloadGb ?? need.downloadGb;
	const mbps = on.mbps && on.mbps > 0 ? on.mbps : 150;
	const load = Math.round((gb * 1000) / mbps) + need.loadSeconds;
	return { ...p, cold: true, firstSeconds: p.eachSeconds + load };
}

/** The price of a table row's run (a voice line by characters, a lipsync by seconds): the same rule. */
export function ownTableQuote(model: string, units: number, plan: { count?: number; warm?: boolean } = {}): OwnPrice {
	const row = OWN_TABLE_SECONDS[model];
	const need = needOf(model);
	const m = view();
	return withLoad(
		ownPrice({
			runSeconds: (row?.perUnit ?? 0) * Math.max(0, units),
			usdHour: rateFor(need.cls, need.downloadGb),
			state: m.state,
			start: startFor(need),
			idleMinutes: prefsNow().idleMinutes,
			count: plan.count,
			warm: plan.warm,
			since: m.since,
		}),
		need,
	);
}

// ───────────────────────── the catalog of the machine ─────────────────────────

let rowsReadAt = 0;
/** While a machine is up, its own `GET /v1/models` refines the bundled list (at most every 10 min, never waited for). */
function refreshRows() {
	const s = view().state;
	if (!(s === "ready" || s === "busy" || s === "idle") || Date.now() - rowsReadAt < 10 * 60_000) return;
	rowsReadAt = Date.now();
	void A.own("/v1/models", { timeoutMs: 15_000 })
		.then((r) => (r.ok ? r.json() : null))
		.then((j) => j && setLiveOwnRows(j))
		.catch(() => {});
}

/** The own generators of a kind (and video mode) on offer now: none without a Vast key. */
export function ownGens(kind: "image" | "video", mode?: string): OwnGen[] {
	if (!hasOwnKey()) return [];
	refreshRows();
	const hf = hfKeyHere();
	void hf;
	return ownModelsFor(kind, mode);
}
export const ownGen = (id: string | undefined): OwnGen | undefined => (isOwnId(id) ? ownGenModel(id) : undefined);

/**
 * The own card's models of a job, priced NOW (§2 «Service per job»: the own card is a service of its own; Settings →
 * Services → Defaults lists these as the job's own-card options, a window lists them only when that job's chosen model
 * is an own one). `usd`: per picture, or per second of video at its start settings, with the start while the card is off.
 */
export function ownModels(
	kind: "image" | "video",
	mode?: string,
): Array<{ id: string; title: string; maker: string; api: "own"; usd: number; unit: "image" | "second"; proven: boolean; licence: string }> {
	return ownGens(kind, mode).map((o) => {
		const values = wsDefaults(o.ws);
		const q = ownQuote(o, values);
		const seconds = o.ws.kind === "video" ? Math.max(1, wsSeconds(o.ws, values)) : 1;
		return {
			id: o.ws.id,
			title: o.ws.title,
			maker: o.ws.maker,
			api: "own" as const,
			usd: Math.round((q.cost / seconds) * 1e6) / 1e6,
			unit: o.ws.kind === "video" ? ("second" as const) : ("image" as const),
			proven: o.meta.proven,
			licence: o.meta.licence.name,
		};
	});
}

/** The expected parts of a start for this model now (the ring's weights): nothing to start while the card is up. */
export function ownStartPlan(model: string): RingPlan {
	let need: OwnNeed;
	try {
		need = needOf(workerRequest(model, {}).model);
	} catch {
		return ringPlan(fallbackStart(0, FALLBACK_RATE.fast).seconds, 0);
	}
	const up = machineUp();
	return ringPlan(up ? 0 : startFor(need).seconds, up ? 0 : need.downloadGb, need.loadSeconds);
}

/** A ring for a start of this model (the job card's, §11). */
export const ownStartRing = (model: string, now = Date.now()) => new StartRing(ownStartPlan(model), now).follow(() => view().percent);

// ───────────────────────── run ─────────────────────────

const TEST = () => process.env.STUDIO_TEST === "1";
const sleep = (ms: number, signal?: AbortSignal) =>
	new Promise<void>((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(t);
				reject(new CancelledError());
			},
			{ once: true },
		);
	});

type WorkerJob = {
	status?: string;
	stage?: string;
	progress?: number;
	outputs?: Array<{ n: number; bytes?: number; sha256?: string; mime?: string }>;
	gpuSeconds?: number;
	error?: string;
};

/**
 * The machine went away under a job. `hard`: the host layer says so (its OwnLost), or the worker no longer knows the job;
 * otherwise a dropped request, which is waited out while the machine is up.
 */
class LostError extends Error {
	constructor(
		message: string,
		readonly hard = false,
	) {
		super(message);
	}
}
const isOwnLost = (e: unknown) => !!e && typeof e === "object" && (e as { lost?: unknown }).lost === true;

const json = { "Content-Type": "application/json" };

async function call<T>(p: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; body: T | null }> {
	let r: Response;
	try {
		r = await A.own(p, init);
	} catch (error) {
		if (init.signal?.aborted) throw new CancelledError();
		throw new LostError((error as Error).message, isOwnLost(error));
	}
	const body = (await r.json().catch(() => null)) as T | null;
	return { status: r.status, body };
}

const stop = (id: string) =>
	A.own(`/v1/jobs/${encodeURIComponent(id)}`, { method: "DELETE", timeoutMs: 10_000 }).then(
		() => undefined,
		() => undefined,
	);

const machineUp = () => ["ready", "busy", "idle"].includes(view().state);

/** Where each result link points, and its hash (the job's answer says it): checked again once the file is here. */
const results = new Map<string, { jobId: string; n: number; sha256?: string }>();

/**
 * One job on the card: ensure the machine (its stage lines go to the job), send the files it lacks, submit with the
 * request's key, follow it, and hand back links to its results. A lost machine starts the job again on the next one,
 * once, with its line.
 */
export async function runOwn(endpoint: string, input0: Record<string, unknown>, output: Output, o: RunOptions = {}): Promise<Answer> {
	throwIfAborted(o.signal);
	// WISHES 161: a voice of the own card's library speaks through its recorded sample (no real person's voice)
	if (
		typeof input0.voice === "string" &&
		input0.voice.startsWith("lib:") &&
		(endpoint === OWN_TTS || endpoint === "own/chatterbox-mtl" || endpoint === "own/fish-drama3-clone")
	) {
		const { librarySample } = await import("./voice-library-files");
		const file = librarySample(input0.voice.slice(4));
		if (!file) throw new StudioError("This library voice is not recorded yet: its sample is made once on the card.");
		const { voice: _v, ...rest } = input0;
		const to = endpoint === OWN_TTS ? OWN_CLONE : endpoint === "own/chatterbox-mtl" ? "own/chatterbox-mtl-clone" : endpoint;
		return runOwn(to, { ...rest, audio: await uploadToOwn(file, o.signal) }, output, o);
	}
	// «extend» on the own card: the clip's last frame, then the picture-to-video model it was listed from
	const base = extendBase(endpoint);
	if (base) {
		const v = typeof input0.video === "string" ? input0.video : typeof input0.video_url === "string" ? input0.video_url : "";
		const sha = HANDLE.exec(v)?.[1];
		const file = sha ? files.get(sha) : undefined;
		if (!file) throw new StudioError("The clip to go on from is no longer on this Mac. Pick it again.");
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-extend-"));
		const still = path.join(dir, "last.jpg");
		const { lastFrame } = await import("@/studio/server/media");
		await lastFrame(file, still, o.signal);
		const { video: _v, video_url: _u, ...rest } = input0;
		o.onStatus?.("The clip's last frame starts the next shot");
		return runOwn(base, { ...rest, image: await uploadToOwn(still, o.signal) }, output, o);
	}
	// a lipsync of a real clip on the card (29.11: «ни один липсинк не работает»): the clip goes as a light copy made on
	// this Mac — 25 fps, the short side at most 480 (InfiniteTalk draws 480p) or 1080 (LatentSync keeps the frame) — and
	// InfiniteTalk is told the clip's own proportions (a phone's vertical clip came out 832×480, its frames squashed)
	if (endpoint === "own/infinitetalk" || endpoint === "own/latentsync16") {
		const v = typeof input0.video === "string" ? input0.video : typeof input0.video_url === "string" ? input0.video_url : "";
		const sha = HANDLE.exec(v)?.[1];
		const file = sha ? files.get(sha) : undefined;
		if (file) {
			o.onStatus?.("Preparing the clip for the card");
			const prep = await lipClip(file, endpoint === "own/infinitetalk" ? 480 : 1080, o.signal);
			const { video_url: _u, ...rest } = input0;
			input0 = {
				...rest,
				video: await uploadToOwn(prep.path, o.signal),
				...(endpoint === "own/infinitetalk" && prep.width > 0 && prep.height > 0 && rest.aspect_ratio === undefined ? { aspect_ratio: `${prep.width}:${prep.height}` } : {}),
			};
		}
	}
	const { model, input } = workerRequest(endpoint, input0);
	// a model behind its authors' terms needs the user's own Hugging Face key: said before anything is rented
	if (ownGenModel(model)?.meta.gated && !hfKeyHere()) throw new StudioError(CARD_WORDS.hfKey);
	const need = { ...needOf(model), model };
	// a job that would cross today's cap is refused before any card starts (its estimate with the start, §7)
	const gen = ownGenModel(model);
	if (gen && !onMyMachine()) {
		let est = 0;
		try {
			est = ownQuote(gen, input as WsValues).cost;
		} catch {}
		const left = (A as { dayLeftUsd?: () => number }).dayLeftUsd?.() ?? Number.POSITIVE_INFINITY;
		if (est > 0 && est > left) throw new StudioError(dayCapWords(prefsNow().dayCapUsd));
	}
	const key =
		o.resumeKey ??
		crypto
			.createHash("sha1")
			.update(`${model}\n${JSON.stringify(input)}`)
			.digest("hex");
	const limit = (TEST() && Number(process.env.STUDIO_TEST_OWN_LIMIT)) || (o.timeoutSeconds ?? 900) * 1000;
	const step = TEST() ? 120 : 1500;
	const attempt = async (again: boolean): Promise<Answer> => {
		try {
			// the manifest's load time rides in `need`; the machine's ring (MachineView.percent) is the job ring's floor
			await A.ensureMachine(need, {
				signal: o.signal,
				onStage: (s) => o.onStatus?.(s),
				onPercent: () => {
					// each new percent re-says the stage, so the job's ring moves with the machine's
					const st = view().stage;
					if (st) o.onStatus?.(st);
				},
			});
		} catch (error) {
			// the card died while it started or loaded the models of this job: the job goes to the next one
			if (isOwnLost(error) && !o.signal?.aborted) throw new LostError((error as Error).message, true);
			throw error;
		}
		// the files the job names, sent now that the machine is there (the host layer skips what it already has)
		const needed = [...handlesIn(input)];
		if (needed.length) o.onStatus?.(SENDING_LINE);
		for (const sha of needed) {
			const file = files.get(sha);
			if (!file || !fs.existsSync(file)) throw new StudioError("A file for this job is no longer on this Mac. Pick it again.");
			throwIfAborted(o.signal);
			try {
				await A.sendFile(file);
			} catch (error) {
				if (o.signal?.aborted) throw new CancelledError();
				if (isOwnLost(error) || !machineUp()) throw new LostError((error as Error).message, true);
				throw error;
			}
		}
		const submitted = await call<{ id?: string; error?: string }>("/v1/jobs", {
			method: "POST",
			headers: json,
			body: JSON.stringify({ model, input, key }),
			signal: o.signal,
			timeoutMs: 30_000,
		});
		const id = submitted.body?.id;
		if (!id) {
			if (!machineUp()) throw new LostError("no job", true);
			throw new StudioError(cardWords(submitted.body?.error, "The card did not take this job."));
		}
		A.jobStarted(id);
		let gpuSeconds: number | undefined;
		let runningSince = 0;
		let misses = 0;
		const loadingSince = Date.now();
		try {
			for (;;) {
				throwIfAborted(o.signal);
				let j: WorkerJob | null = null;
				try {
					const r = await call<WorkerJob>(`/v1/jobs/${encodeURIComponent(id)}`, { signal: o.signal, timeoutMs: 20_000 });
					if (r.status === 404) throw new LostError("unknown job", true);
					j = r.body;
					misses = 0;
				} catch (error) {
					if (!(error instanceof LostError)) throw error;
					// a dropped connection while the machine is up is waited out; a machine that is gone is a lost job
					if (error.hard || !machineUp() || ++misses > 40) throw error;
					await sleep(step * 2, o.signal);
					continue;
				}
				const status = String(j?.status ?? "");
				if (status === "done") {
					const outs = (j?.outputs ?? []).filter((x) => Number.isInteger(x.n));
					if (!outs.length) throw new StudioError("The card finished without a file.");
					const urls = outs.map((x) => {
						const url = `own-result:${id}/${x.n}`;
						results.set(url, { jobId: id, n: x.n, ...(x.sha256 ? { sha256: x.sha256 } : {}) });
						return url;
					});
					o.onProgress?.(1);
					if (typeof j?.gpuSeconds === "number") gpuSeconds = j.gpuSeconds;
					// the job's own seconds (real run 5: a 5-s video took ~6 min after its model was on the card): waiting +
					// model load vs the run on the card, against the estimate
					try {
						const now = Date.now();
						const run = runningSince ? Math.round((now - runningSince) / 1000) : 0;
						const before = Math.round(((runningSince || now) - loadingSince) / 1000);
						(A as { jobNote?: (l: string) => void }).jobNote?.(
							`job ${model}: waiting/loading ${before} s, on the card ${run} s${typeof j?.gpuSeconds === "number" ? ` (worker ${Math.round(j.gpuSeconds)} s)` : ""}${o.expectSeconds ? `, estimate ${Math.round(o.expectSeconds)} s` : ""}`,
						);
						// the generator's own lines on how the models went into the card's memory (partially = it did not fit)
						const notes = (j as { notes?: unknown })?.notes;
						if (Array.isArray(notes))
							for (const n of notes.slice(-8)) if (typeof n === "string") (A as { jobNote?: (l: string) => void }).jobNote?.(`  ${n.slice(0, 160)}`);
					} catch {}
					// the card's seconds × its rate, like every other job: a worker that did not time this one (the voice runs
					// outside the generator: real run 5 showed $0) is timed here, from its start on the card
					if (!(gpuSeconds && gpuSeconds > 0)) gpuSeconds = Math.max(1, (Date.now() - (runningSince || loadingSince)) / 1000);
					const usd = jobUsd(gpuSeconds, view().usdHour ?? rateFor(need.cls));
					const answer: Answer =
						output === "image" ? { images: urls.map((url) => ({ url })) } : output === "audio" ? { audio: { url: urls[0] } } : { video: { url: urls[0] } };
					return { ...answer, ...(usd !== undefined ? { usd } : {}) };
				}
				if (status === "failed") throw new StudioError(cardWords(j?.error));
				// cancelled on the card while nobody here stopped it (a cancelled job of the same call before an old worker): once
				// more with a fresh key
				if (status === "cancelled" && !o.signal?.aborted && !again && machineUp() && !view().state.startsWith("return"))
					throw new LostError("cancelled on the card", false);
				if (status === "cancelled") throw new CancelledError();
				if (status === "running") {
					// the model's own time starts now, not while the card was rented or the models loaded
					if (!runningSince) {
						runningSince = Date.now();
						o.onStatus?.(MAKING_LINE);
					}
					if (Date.now() - runningSince > limit) {
						await stop(id);
						throw new StudioError(`The card did not finish within ${Math.max(1, Math.round(limit / 60000))} min; the job was stopped.`);
					}
					if (typeof j?.progress === "number") o.onProgress?.(Math.max(0, Math.min(0.99, j.progress)));
				} else {
					// waiting for the card (another job runs) or loading its models: a stage, not the model's time
					o.onStatus?.(j?.stage || (status === "loading" ? LOADING_LINE : WAITING_LINE));
					if (Date.now() - loadingSince > 45 * 60_000) throw new StudioError("The models did not load on this card.");
				}
				await sleep(step, o.signal);
			}
		} catch (error) {
			// a cancel stops the sampler at once: the card is free for the next job
			if (error instanceof CancelledError || o.signal?.aborted) await stop(id);
			throw error;
		} finally {
			A.jobEnded(id, gpuSeconds);
		}
	};
	// the host died mid-job: another host is taken and the job starts again (§12) — once on an on-demand card, up to
	// three times on the cheap seat (§14.5: an interruptible card may be outbid; the user sees one job)
	const tries = (prefsNow() as { economy?: boolean }).economy ? 4 : 2;
	for (let n = 0; ; n++) {
		try {
			return await attempt(n > 0);
		} catch (error) {
			if (!(error instanceof LostError) || o.signal?.aborted) throw error instanceof LostError ? new CancelledError() : error;
			if (n + 1 >= tries) throw new StudioError("The card was lost twice; this job was not finished.");
			o.onStatus?.(LOST_LINE);
		}
	}
}

/** A result from the machine to this Mac (ranged, resumable: the host layer), its hash checked against the job's answer. */
export async function fetchOwnResult(url: unknown, dest: string, signal?: AbortSignal): Promise<string> {
	const m = typeof url === "string" ? /^own-result:([^/]+)\/(\d+)$/.exec(url) : null;
	if (!m) throw new StudioError("The card finished without a file.");
	const known = results.get(url as string);
	await A.fetchResult(m[1], Number(m[2]), dest, { signal, ...(known?.sha256 ? { expect: known.sha256 } : {}) });
	if (known?.sha256) {
		const got = await sha256Of(dest, signal).catch(() => "");
		if (got !== known.sha256) {
			fs.rmSync(dest, { force: true });
			throw new StudioError("The result arrived damaged; nothing was saved.");
		}
	}
	results.delete(url as string);
	return dest;
}

// ───────────────────────── the per-job figures ─────────────────────────

const home = () => process.env.LIPSYNC_HOME || supportDir();
const spendFile = () => path.join(home(), "own-spend.json");

/**
 * The per-job figures of the own card (each job's own card time, §11): its share of the session the host layer books
 * under «machine» — kept by task for «Spent», never added to the session's total a second time.
 */
export function ownSpent(): { jobs: number; byTask: Record<string, number> } {
	try {
		const j = JSON.parse(fs.readFileSync(spendFile(), "utf8"));
		return { jobs: Number(j.jobs) || 0, byTask: j.byTask && typeof j.byTask === "object" ? j.byTask : {} };
	} catch {
		return { jobs: 0, byTask: {} };
	}
}

export function addOwnSpend(task: FalTask | "machine", usd: number) {
	if (!(usd > 0) || (process.env.NODE_ENV === "test" && !process.env.LIPSYNC_HOME)) return;
	try {
		const s = ownSpent();
		s.jobs += usd;
		s.byTask[task] = (s.byTask[task] ?? 0) + usd;
		fs.mkdirSync(home(), { recursive: true });
		fs.writeFileSync(`${spendFile()}.tmp`, JSON.stringify(s), { mode: 0o600 });
		fs.renameSync(`${spendFile()}.tmp`, spendFile());
	} catch {}
}

export const ownProvider: Provider = {
	id: "own",
	label: "Own card",
	hasKey: hasOwnKey,
	upload: uploadToOwn,
	run: runOwn,
	save: fetchOwnResult,
	spend: addOwnSpend,
};
