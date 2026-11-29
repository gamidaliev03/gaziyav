// The own card's catalog (docs/OWN-GPU.md §9, §10). ONE list: the worker's manifests/models.json, copied by its pack.mjs
// to models.bundled.json (and refined by the machine's own GET /v1/models while one runs). From it come the generator
// rows in WaveSpeed's `/models` shape (normalised by the same wsNormalize() the paid lists use, so the same schema-built
// windows draw them) AND the rows of the voice and lipsync tables (those windows are table-driven, like WaveSpeed's):
// ids, input names, packs and seconds — nothing is written here by hand. A model the worker does not serve is not listed.
// Pure: the page and the server share it (no Node imports, no machine): the price and the machine are the server's.
import type { FalModel } from "../fal/models";
import { type WsGenModel, type WsRaw, WS_GEN_TYPES, wsDefaults, wsNormalize, wsSeconds, type WsValues } from "../wavespeed/schema";
import { BUNDLED } from "./catalog-bundled";

/** The card sizes of the spec (§2): the same literals as package A's host/types.ts. */
export type CardClass = "light" | "fast" | "big";
import { CLASS_VRAM_GB, fitsCard, slowOn } from "./speed";
const CLASSES: CardClass[] = ["fast", "big", "light"];

export interface OwnLicence {
	id: string;
	name: string;
	url: string;
	/** Its limits in a line or two (information: one quiet line in the model's info, never a gate, §2 «Licences»). */
	limits?: string;
}

/** What a row needs on the card, from its `own` block. */
export interface OwnMeta {
	classes: CardClass[];
	packs: Partial<Record<CardClass, string[]>>;
	downloadGb: Partial<Record<CardClass, number>>;
	/** Seconds of the card per unit: `per` one picture / run, one clip at its default length, one second of output. */
	seconds: Partial<Record<CardClass, { base: number; per?: "run" | "image" | "clip" | "second" | "1k-chars" }>>;
	licence: OwnLicence;
	quick?: boolean;
	proven: boolean;
	/** The model's memory on the card (GB, the manifest's `vramGb`): its load time, the ring's last stage. */
	vramGb?: number;
	/** Behind its authors' terms on Hugging Face: opened with the user's own key (Settings → Services). */
	gated?: boolean;
	/** The class of its full-quality build (the default; a smaller card's build only when that card is picked). */
	full?: CardClass;
	/** Wish 163: the largest file (GB): what must fit the card's memory, else streams from RAM each step. */
	workGb?: number;
	/** The host RAM (GB) the model needs when part of it streams from RAM. */
	ramGb?: number;
	/** A backend that cannot stream from RAM: the least card memory it runs on (GB). */
	minVramGb?: number;
	/** Its weights come down only when it is first used, never in the start's preload (LatentSync: the owner's condition). */
	onDemand?: boolean;
}

export interface OwnGen {
	ws: WsGenModel;
	meta: OwnMeta;
}

export const OWN_PREFIX = "own/";
export const isOwnId = (id: string | undefined): boolean => typeof id === "string" && id.startsWith(OWN_PREFIX);

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const isClass = (v: unknown): v is CardClass => v === "light" || v === "fast" || v === "big";

/** A row's `own` block, checked; null when it is not one the app can run (no class, no licence, no seconds). */
export function ownMetaOf(raw: unknown): OwnMeta | null {
	if (!raw || typeof raw !== "object") return null;
	const o = raw as Record<string, unknown>;
	const classes = Array.isArray(o.classes) ? o.classes.filter(isClass) : [];
	if (!classes.length) return null;
	const lic = o.licence as Record<string, unknown> | undefined;
	if (!lic || typeof lic.id !== "string" || typeof lic.name !== "string") return null;
	const packs: OwnMeta["packs"] = {};
	const downloadGb: OwnMeta["downloadGb"] = {};
	const seconds: OwnMeta["seconds"] = {};
	for (const c of classes) {
		const p = (o.packs as Record<string, unknown> | undefined)?.[c];
		if (Array.isArray(p)) packs[c] = p.filter((x): x is string => typeof x === "string");
		const d = num((o.downloadGb as Record<string, unknown> | undefined)?.[c]);
		if (d !== undefined) downloadGb[c] = d;
		const s = (o.seconds as Record<string, unknown> | undefined)?.[c] as { base?: unknown; per?: unknown } | undefined;
		const base = num(s?.base);
		if (base !== undefined && base > 0)
			seconds[c] = { base, ...(typeof s?.per === "string" && ["run", "image", "clip", "second", "1k-chars"].includes(s.per) ? { per: s.per as "run" } : {}) };
	}
	if (!Object.keys(seconds).length) return null;
	return {
		classes,
		packs,
		downloadGb,
		seconds,
		licence: {
			id: lic.id,
			name: lic.name,
			url: typeof lic.url === "string" ? lic.url : "",
			...(typeof lic.limits === "string" && lic.limits.trim() ? { limits: lic.limits.trim() } : {}),
		},
		...(o.quick === true ? { quick: true } : {}),
		...(o.full === "light" || o.full === "fast" || o.full === "big" ? { full: o.full as CardClass } : {}),
		proven: o.proven === true,
		...(num(o.vramGb) ? { vramGb: num(o.vramGb) } : {}),
		...(o.gated === true ? { gated: true } : {}),
		...(num(o.workGb) ? { workGb: num(o.workGb) } : {}),
		...(num(o.ramGb) ? { ramGb: num(o.ramGb) } : {}),
		...(num(o.minVramGb) ? { minVramGb: num(o.minVramGb) } : {}),
		...(o.onDemand === true ? { onDemand: true } : {}),
	};
}

/** Who made the weights of a row (the manifest's `own.maker` when it says, else by the id's name). */
const MAKERS: Array<[RegExp, string]> = [
	[/z-image/, "Alibaba Tongyi"],
	[/qwen/, "Alibaba Qwen"],
	[/wan2/, "Alibaba Wan"],
	[/h3|minimax/, "MiniMax"],
	[/ltx/, "Lightricks"],
	[/hunyuan/, "Tencent"],
	[/flux/, "Black Forest Labs"],
	[/infinitetalk/, "MeiGen"],
	[/fish|drama/, "Fish Audio"],
	[/esrgan/, "Tencent ARC"],
];
function makerOf(id: string, said: unknown): string {
	if (typeof said === "string" && said.trim()) return said.trim();
	return MAKERS.find(([re]) => re.test(id))?.[1] ?? "Open model";
}

const rowsOf = (manifest: unknown): unknown[] =>
	Array.isArray(manifest)
		? manifest
		: manifest && typeof manifest === "object" && Array.isArray((manifest as { models?: unknown }).models)
			? (manifest as { models: unknown[] }).models
			: [];

/** Seconds the model takes to load once its packs are on the card (the ring's last stage): from its memory size. */
export const loadSecondsOf = (meta: Pick<OwnMeta, "vramGb"> | undefined): number => Math.round(Math.min(90, Math.max(8, (meta?.vramGb ?? 16) * 1.5)));

/** The rows of a manifest (an array, or `{ models: [...] }`) → the own generators the app offers (pictures, video). */
export function ownRowsFrom(manifest: unknown): OwnGen[] {
	const list = rowsOf(manifest);
	const out: OwnGen[] = [];
	const seen = new Set<string>();
	for (const r of list) {
		const row = r as WsRaw & { own?: unknown };
		if (!row || typeof row.model_id !== "string" || !isOwnId(row.model_id) || seen.has(row.model_id)) continue;
		if (
			!WS_GEN_TYPES[
				String(row.type ?? "")
					.toLowerCase()
					.replace(/_/g, "-")
			]
		)
			continue;
		const meta = ownMetaOf(row.own);
		if (!meta) continue;
		const ws = wsNormalize({ ...row, base_price: 0 });
		if (!ws) continue;
		seen.add(ws.id);
		const gen: OwnGen = { ws: { ...ws, maker: makerOf(ws.id, (row.own as { maker?: unknown }).maker), spicy: false }, meta };
		out.push(gen);
		const ext = extendOf(gen);
		if (ext && !seen.has(ext.ws.id)) {
			seen.add(ext.ws.id);
			out.push(ext);
		}
	}
	return out;
}

/** The own card's «extend»: a picture-to-video model given the clip instead — the run starts from its last frame (parity, 28.11). */
export const OWN_EXTEND = "#extend";
export const extendBase = (id: string): string | null => (id.endsWith(OWN_EXTEND) ? id.slice(0, -OWN_EXTEND.length) : null);
function extendOf(g: OwnGen): OwnGen | null {
	if (g.ws.kind !== "video" || g.ws.mode !== "image") return null;
	const pic = g.ws.fields.find((f) => f.role === "image");
	if (!pic || g.ws.fields.some((f) => f.role === "lastImage")) return null;
	const fields = g.ws.fields.map((f) =>
		f === pic
			? {
					name: "video",
					role: "video" as const,
					type: "string" as const,
					required: true,
					media: "video" as const,
					note: "The clip to go on from: its last frame starts the next shot",
				}
			: f,
	);
	return { ws: { ...g.ws, id: g.ws.id + OWN_EXTEND, mode: "extend", type: "video-extend", title: `${g.ws.title} · extend`, fields }, meta: g.meta };
}

// ───────────────────────── the catalog in use ─────────────────────────

type Holder = { __gaziyavOwnCatalog?: { bundled: OwnGen[]; live: OwnGen[] | null; byId: Map<string, OwnGen> }; __gaziyavOwnOn?: boolean };
const g = globalThis as Holder;

function holder() {
	if (!g.__gaziyavOwnCatalog) {
		const bundled = ownRowsFrom(BUNDLED);
		g.__gaziyavOwnCatalog = { bundled, live: null, byId: new Map(bundled.map((m) => [m.ws.id, m])) };
		fillTables(BUNDLED);
	}
	return g.__gaziyavOwnCatalog;
}

/**
 * The machine's own `GET /v1/models` answer refines the bundled list (the worker is always the app's own version, so
 * its rows are the truth for this session); an answer with no row the app can run keeps the bundled list.
 */
export function setLiveOwnRows(manifest: unknown) {
	const live = ownRowsFrom(manifest);
	if (!live.length) return;
	const h = holder();
	h.live = live;
	h.byId = new Map([...h.bundled, ...live].map((m) => [m.ws.id, m]));
	fillTables(manifest);
}

/** For tests: the catalog from these rows. */
export function setOwnRowsForTest(manifest: unknown) {
	const bundled = ownRowsFrom(manifest);
	g.__gaziyavOwnCatalog = { bundled, live: null, byId: new Map(bundled.map((m) => [m.ws.id, m])) };
	for (const k of Object.keys(OWN_TABLE_SECONDS)) delete OWN_TABLE_SECONDS[k];
	OWN_FAL_MODELS.length = 0;
	fillTables(manifest);
}

/** Whether the build lists only rows a release marked proven (the public build); the owner's lists all, marked. */
const provenOnly = () => typeof process !== "undefined" && process.env?.GZ_OWN_PROVEN_ONLY === "1";

export const ownCatalog = (): OwnGen[] => {
	const h = holder();
	const list = h.live ?? h.bundled;
	return provenOnly() ? list.filter((m) => m.meta.proven) : list;
};
export const ownGenModel = (id: string | undefined): OwnGen | undefined => (isOwnId(id) ? holder().byId.get(id as string) : undefined);
export const ownModelsFor = (kind: "image" | "video", mode?: string): OwnGen[] =>
	ownCatalog().filter((m) => m.ws.kind === kind && (kind === "image" || !mode || m.ws.mode === mode));

/** The class a row runs on: the one asked in the row's settings when the row takes it, else fast, else its first. */
export function classFor(
	meta: Pick<OwnMeta, "classes" | "seconds"> & { full?: CardClass; workGb?: number; minVramGb?: number },
	asked: "auto" | CardClass = "auto",
): CardClass {
	if (asked !== "auto" && meta.classes.includes(asked)) return asked;
	// wish 163 («вставил API — творишь за копейки»): every class runs the same files, so «Auto» is the cheapest class whose
	// card runs it in a sensible time (and has the memory a backend that cannot stream needs); else the largest
	return classOrder(meta)[0] ?? meta.full ?? CLASSES.find((c) => meta.classes.includes(c)) ?? meta.classes[0];
}

/** The classes to try for a model, cheapest first: those that run it in a sensible time, then the larger ones. */
export function classOrder(meta: Pick<OwnMeta, "classes" | "seconds"> & { workGb?: number; minVramGb?: number }): CardClass[] {
	const all = (["light", "fast", "big"] as CardClass[]).filter((c) => meta.classes.includes(c));
	const maxGb: Record<CardClass, number> = { light: 31, fast: 79, big: 200 };
	const fits = all.filter((c) => fitsCard(meta, maxGb[c]));
	const first = fits.findIndex((c) => !slowOn(meta, c === "light" ? "RTX 4090" : c === "fast" ? "RTX 5090" : "RTX PRO 6000", CLASS_VRAM_GB[c]));
	return first < 0 ? fits.slice(-1) : fits.slice(first);
}

/**
 * Seconds of the card one run of this request takes on a class (the manifest's figure, or this install's measured one
 * in its place): per picture / run as it is; per clip scaled by the length asked against the model's default length; per
 * second by the seconds made.
 */
export function ownSeconds(o: OwnGen, cls: CardClass, values: WsValues = {}, mediaSeconds?: number, measuredBase?: number | null): number {
	const s = o.meta.seconds[cls] ?? o.meta.seconds[classFor(o.meta)] ?? Object.values(o.meta.seconds)[0];
	if (!s) return 0;
	const base = measuredBase && measuredBase > 0 ? measuredBase : s.base;
	const per = s.per ?? (o.ws.kind === "image" ? "image" : "clip");
	if (per === "second") return base * wsSeconds(o.ws, values, mediaSeconds);
	if (per === "clip" && o.ws.kind === "video") {
		const asked = wsSeconds(o.ws, values, mediaSeconds);
		const usual = wsSeconds(o.ws, wsDefaults(o.ws));
		return base * Math.max(0.2, asked / Math.max(1, usual));
	}
	return base;
}

// ───────────────────────── whether the own card is on offer (a Vast key) ─────────────────────────

/** Set by whoever learns it (the server's provider on every key read, the page from its status): no key → nothing listed. */
export const setOwnOnOffer = (on: boolean) => {
	g.__gaziyavOwnOn = on;
};
export const ownOnOffer = (): boolean => g.__gaziyavOwnOn === true;

// ───────────────────────── voice and lipsync on the own card (table rows, from the same manifest) ─────────────────────────

export const OWN_INFINITETALK = "own/infinitetalk";

/** Seconds of the card per unit of a table row (a line of 1,000 characters, a second of the clip), on its class. */
export const OWN_TABLE_SECONDS: Record<string, { cls: CardClass; perUnit: number; packs: string[]; downloadGb: number; loadSeconds: number; onDemand?: boolean }> = {};

/** A model whose weights are fetched only on its first use: never put on the card ahead of time. */
export const isOnDemand = (id: string): boolean => !!(ownGenModel(id)?.meta.onDemand || OWN_TABLE_SECONDS[id]?.onDemand);

/** The fast card's rate the table rows are listed by before any offer was read (Vast RTX 5090 median, 27.11.2026). */
const TABLE_RATE = 0.807;
const unitUsd = (perUnit: number) => Math.round(((perUnit * TABLE_RATE) / 3600) * 1e6) / 1e6;

/** Voice, voice from a sample and lipsync on the own card: rows of the same tables as WaveSpeed's (price: the card's time, warm). */
export const OWN_FAL_MODELS: FalModel[] = [];
const licences = new Map<string, OwnLicence>();

const propsOf = (row: WsRaw): Record<string, unknown> =>
	((row as { api_schema?: { api_schemas?: Array<{ request_schema?: { properties?: Record<string, unknown> } }> } }).api_schema?.api_schemas?.[0]?.request_schema
		?.properties ?? {}) as Record<string, unknown>;

/**
 * The manifest's speech rows (`text-to-speech`: ready voices, or a voice from a sample when the row takes `audio`) and its
 * lipsync rows (`audio-to-video` taking `audio` with `video` or `image`) → the voice and lipsync tables.
 */
/** Fish Audio Drama 3 on the own card: the premium voice (wish 164). */
export const FISH_DRAMA = "own/fish-drama3-clone";

function fillTables(manifest: unknown) {
	const rows: FalModel[] = [];
	for (const r of rowsOf(manifest)) {
		const row = r as WsRaw & { own?: unknown; name?: unknown; description?: unknown };
		if (!row || typeof row.model_id !== "string" || !isOwnId(row.model_id)) continue;
		const type = String(row.type ?? "")
			.toLowerCase()
			.replace(/_/g, "-");
		const props = propsOf(row);
		const speech = type === "text-to-speech";
		const lips = type === "audio-to-video" && "audio" in props && ("video" in props || "image" in props);
		// the voice changer and the text model: run by the card like the rest, listed in no window table
		const other = type === "voice-to-voice" || type === "text-generation" || type === "voice-design";
		if (!speech && !lips && !other) continue;
		const meta = ownMetaOf(row.own);
		if (!meta) continue;
		// a row the rented cards cannot run yet (its server's own requirements): never offered, so never a failed run
		if (typeof (row.own as { unavailable?: unknown }).unavailable === "string") continue;
		// a voice rents the cheapest card that fits it when that card's build is the very same files (the owner, 28.11)
		const own = classFor(meta);
		const cls = speech && meta.classes.includes("light") && JSON.stringify(meta.packs.light ?? []) === JSON.stringify(meta.packs[own] ?? []) ? "light" : own;
		const per = meta.seconds[cls];
		if (!per) continue;
		const id = row.model_id;
		OWN_TABLE_SECONDS[id] = { cls, perUnit: per.base, packs: meta.packs[cls] ?? [], downloadGb: meta.downloadGb[cls] ?? 0, loadSeconds: loadSecondsOf(meta), ...(meta.onDemand ? { onDemand: true } : {}) };
		licences.set(id, meta.licence);
		const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : id.slice(OWN_PREFIX.length);
		const note = typeof row.description === "string" ? row.description.trim() : "";
		const maker = makerOf(id, (row.own as { maker?: unknown }).maker);
		const clone = speech && "audio" in props;
		if (other) continue;
		// premium choice, its card said first; it speaks a voice from a sample (his voices, the library), so it is listed
		// for speech too
		const premium = id === FISH_DRAMA;
		const premiumNote = "Premium: needs a card from 48 GB; its time on that card is shown before the start";
		if (speech)
			for (const task of premium ? (["tts", "clone"] as const) : ([clone ? "clone" : "tts"] as const))
				rows.push({
					id,
					task,
					title: `${name} · own card`,
					maker,
					note: premium ? premiumNote : note,
					unit: task === "clone" ? "voice" : "1k-chars",
					usd: task === "clone" ? 0 : unitUsd(per.base),
					api: "own",
				} as FalModel);
		else
			rows.push({
				id,
				task: "lipsync",
				title: `${name} · own card`,
				maker,
				note,
				unit: "second",
				usd: unitUsd(per.base),
				lipFor: ["real_footage", "head_turns"],
				api: "own",
			} as FalModel);
	}
	if (!rows.length) return;
	// Qwen3 TTS first in speech and in voices from a sample (the default), Fish Drama 3 (premium) last
	const rank = (m: FalModel) => (/qwen3-tts/.test(m.id) ? 0 : m.id === FISH_DRAMA ? 2 : 1);
	rows.sort((a, b) => rank(a) - rank(b));
	OWN_FAL_MODELS.length = 0;
	OWN_FAL_MODELS.push(...rows);
}

fillTables(BUNDLED);

/** A table row's licence (information, like a generator row's). */
export const ownTableLicence = (id: string): OwnLicence | undefined => licences.get(id);

/** The own table rows on offer now (none without a Vast key). */
export const ownTableModels = (on = ownOnOffer()): FalModel[] => (on ? (holder(), OWN_FAL_MODELS) : []);
export const ownFalModel = (id: string | undefined): FalModel | undefined =>
	id && isOwnId(id) ? (holder(), OWN_FAL_MODELS.find((m) => m.id === id)) : undefined;

/**
 * One service per job (§2 «Service per job»): a model list keeps only the rows of the chosen model's service — the own
 * card's when the job runs there, the paid ones otherwise; never both in one list.
 */
export const sameService = <T extends { api?: string }>(list: T[], chosenApi: string | undefined): T[] =>
	list.filter((m) => (m.api === "own") === (chosenApi === "own"));
