// The models each AI feature can use, what they cost and the default (cheap and good): WaveSpeed's voices, clones,
// lipsync and text, and kie.ai's written pictures and video (WaveSpeed's own picture and video generators are
// not written here: they come from its list, src/wavespeed/gen-catalog.ts). Shared by the page (pickers, prices) and the server (the calls). Prices are each API's own
// list prices in US dollars, read from its own pages on 06.11.2026 (docs/PRICES.md; src/fal/__tests__/prices-read.json holds
// the table the unit tests hold these numbers against); with a key, Settings shows the live price from fal's pricing API.
import { WS_LATENTSYNC, WS_LLM_DEFAULT, WS_MODELS, WS_QWEN_CLONE, WS_QWEN_TTS } from "../wavespeed/catalog";
import { platformOf } from "../wavespeed/voice-platforms";
import { KIE_IMAGES, KIE_VIDEO_MODELS } from "../kie/catalog";
import { ownFalModel, ownOnOffer, ownTableModels } from "../owngpu/catalog";
import { type AiApi, type Keys, videoRate } from "./video";

export type { AiApi, Keys };

export type FalTask = "lipsync" | "tts" | "clone" | "image" | "video" | "llm";

export const FAL_TASKS: { id: FalTask; title: string; note: string }[] = [
	{ id: "lipsync", title: "Lipsync", note: "New lips on a person in a clip, to any speech" },
	{ id: "tts", title: "Voice", note: "Text to speech: voice-overs, the dub, lipsync from text" },
	{ id: "image", title: "AI image", note: "Pictures from a description (and from reference pictures)" },
	{ id: "video", title: "AI video", note: "Clips from text, pictures, motion, an edited clip or a talking photo" },
	{ id: "llm", title: "AI agent", note: "The editing agent, AI scripts, the dub's translation" },
];

/** How a model is billed: what one run of it costs is `price(...)` below. */
export type PriceUnit = "clip" | "second" | "5s" | "1k-chars" | "image" | "voice" | "minute" | "tokens";

export interface FalModel {
	/** fal's endpoint id (POST https://queue.fal.run/<id>). */
	id: string;
	task: FalTask;
	title: string;
	/** Who made it, as fal lists it. */
	maker: string;
	note: string;
	unit: PriceUnit;
	/** US dollars per unit (for "clip": the first `included` seconds). */
	usd: number;
	/** "clip": seconds the clip price covers; the rest is `extra` per second. */
	included?: number;
	extra?: number;
	/** Lipsync: the longest source clip (seconds) the model takes. */
	maxSeconds?: number;
	minSeconds?: number;
	/** Video: the picture-to-video endpoint (`id` is the text-to-video one); `needsImage` = picture-to-video only. */
	i2v?: string;
	needsImage?: boolean;
	/** Runs on kie.ai, ArgoLink, WaveSpeed or the user's own card (absent: WaveSpeed). */
	api?: "kie" | "argo" | "wavespeed" | "own";
	/** Pictures: reference pictures past `free` cost `usd` each on top of the price of the picture. */
	extraRefs?: { free: number; usd: number };
	/** Lipsync: what the model is for, as keys the page translates (the ladder; studio/server/lip-ladder.ts). */
	lipFor?: string[];
	/** Lipsync: the shortest side it takes, in pixels. */
	minSide?: number;
}

/** fal.ai was taken out on 22.11 (the owner: WaveSpeed for voices, lipsync and the rest, kie.ai for pictures and video): nothing runs there. */
export const FAL_MODELS: FalModel[] = [];

/** kie.ai's models of the same tasks, read from its model pages (src/kie/catalog.ts). */
export const KIE_MODELS: FalModel[] = [
	...KIE_IMAGES.map((m): FalModel => ({ id: m.id, api: "kie", task: "image", title: m.title, maker: m.maker, note: m.note, unit: "image", usd: m.usd, ...(m.refFee ? { extraRefs: m.refFee } : {}) })),
	...KIE_VIDEO_MODELS.filter((v) => v.mode === "text").map((v): FalModel => ({ id: v.id, api: "kie", task: "video", title: v.title, maker: v.maker, note: v.note, unit: "second", usd: videoRate(v) })),
];

/** ArgoLink's models: the Seedance 2.0 family (src/argo/catalog.ts); it has no pictures, voices or lipsync here. */
export const ARGO_MODELS: FalModel[] = [];


/** Tasks of WaveSpeed's written table (voices, clones, lipsync, text); its pictures and video come from its own list. */
export const WS_TASKS: FalTask[] = ["tts", "clone", "lipsync", "llm"];
export const FAL_ONLY: FalTask[] = WS_TASKS;

/** The image-to-image endpoint used when a picture model gets reference pictures. */
export const IMAGE_EDIT: Record<string, string> = {
	"fal-ai/bytedance/seedream/v4/text-to-image": "fal-ai/bytedance/seedream/v4/edit",
	"fal-ai/nano-banana": "fal-ai/nano-banana/edit",
	"fal-ai/flux/schnell": "fal-ai/bytedance/seedream/v4/edit",
};

export const FAL_DEFAULTS: Record<FalTask, string> = {
	lipsync: WS_LATENTSYNC,
	tts: WS_QWEN_TTS,
	clone: WS_QWEN_CLONE,
	image: "bytedance/seedream-v4-text-to-image",
	video: "bytedance/seedance-2-mini#text",
	llm: WS_LLM_DEFAULT,
};

/** The API a model runs on. */
export const apiOf = (m: Pick<FalModel, "api"> | undefined): AiApi => m?.api ?? "wavespeed";

/** One comparable amount per task: a second of video, a picture, 1,000 characters, a 10 s piece (lipsync). */
const UNIT_AMOUNT: Partial<Record<FalTask, number>> = { video: 1, image: 1, tts: 1000, lipsync: 10, clone: 30 };

/** What a model costs for that amount: the number lists are sorted by. A price that isn't known is last (Infinity). */
export function comparable(m: FalModel, unitUsd = m.usd): number {
	const v = m.unit === "tokens" ? unitUsd : price(m, UNIT_AMOUNT[m.task] ?? 1, unitUsd);
	return v > 0 && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
}

/** Cheapest first; the sort is stable, so equal prices keep the catalog's order (fal's before kie's). */
export const byPrice = <T,>(list: T[], of: (m: T) => number): T[] => [...list].sort((a, b) => of(a) - of(b) || 0);

/** The models of a task, from every API that has a key, in one list, cheapest first. No key at all: all of them. */
export function modelsFor(task: FalTask, _keys?: Keys): FalModel[] {
	// one task, one API: voices, clones, lipsync and text are WaveSpeed's, pictures and video are kie.ai's
	// (the own card's rows only with a Vast key: docs/OWN-GPU.md §10)
	return byPrice([...WS_MODELS, ...KIE_MODELS, ...ownTableModels(_keys?.own ?? ownOnOffer())].filter((m) => m.task === task), (m) => comparable(m));
}
export const falModel = (id: string | undefined): FalModel | undefined => WS_MODELS.find((m) => m.id === id) ?? KIE_MODELS.find((m) => m.id === id) ?? ownFalModel(id);

/** The fal wire's Qwen speech ids (the browser edition): which platform a WaveSpeed model belongs to is platformOf() in wavespeed/voice-platforms.ts. */
export const isQwenVoice = (id: string) => id.includes("qwen-3-tts") || id.includes("qwen3-tts");
/** The fal wire's ElevenLabs speech ids (none is offered; WaveSpeed's ElevenLabs models are a platform of their own). */
export const isElevenVoice = (id: string) => id.includes("elevenlabs/tts");
/** The ElevenLabs model a voice of fal's ElevenLabs list switches to when another speech model is picked. */
export const ELEVEN_DEFAULT = "fal-ai/elevenlabs/tts/multilingual-v2";

/** The pick saved for a task, when it is a model of that task (any API). */
function pickOf(task: FalTask, choices: Partial<Record<FalTask, string>> | undefined): FalModel | undefined {
	const pick = falModel(choices?.[task]);
	if (pick && pick.task === task) return pick;
	if (task === "llm" && choices?.llm && /^[\w.-]+\/[\w.:-]+$/.test(choices.llm)) {
		// Any OpenRouter model id typed by the user: billed by tokens, priced by fal.
		return { id: choices.llm, task: "llm", title: choices.llm, maker: choices.llm.split("/")[0], note: "", unit: "tokens", usd: 0 };
	}
	return undefined;
}

/**
 * The model a task uses: the pick (one per task, whichever API it is on), and the pick alone decides the API. A pick
 * whose API has no key (or no pick yet) gives the default of an API that has one, fal's first. The clone follows the
 * voice model's family (a Qwen embedding can't speak through MiniMax) and is fal's alone.
 */
export function chosenModel(task: FalTask, choices: Partial<Record<FalTask, string>> | undefined, keys?: Keys): FalModel {
	// The clone follows the voice model's platform: Qwen reads the sample at every line, MiniMax trains a voice once. A
	// platform that can't clone (ElevenLabs) has no clone model: callers ask platformOf(model).clone first; the Qwen row
	// stands in here only so the answer is always a model.
	if (task === "clone") return falModel(platformOf(chosenModel("tts", choices, keys).id)?.clone?.endpoint ?? WS_QWEN_CLONE) as FalModel;
	return pickOf(task, choices) ?? (falModel(FAL_DEFAULTS[task]) as FalModel);
}

/** The speech model an added voice speaks with: the picked voice model itself (a voice belongs to its platform). */
export const cloneTts = (choices: Partial<Record<FalTask, string>> | undefined): FalModel => chosenModel("tts", choices);

/** Whether fal's live price (its unit as fal names it) is the catalog's unit, so the one can stand in for the other. */
export function sameUnit(m: FalModel, unit: string): boolean {
	const u = unit.toLowerCase();
	if (m.unit === "second") return /second/.test(u);
	if (m.unit === "image") return /image|megapixel/.test(u) && m.id !== "fal-ai/flux/schnell";
	if (m.unit === "1k-chars") return /1000|thousand|1k/.test(u);
	return false;
}

/** The unit price a run is priced and billed by: fal's live price when it is known and in the same unit, else the catalog's. */
export function liveUnit(m: FalModel, live: { usd: number; unit: string } | undefined): number {
	return live && Number.isFinite(live.usd) && live.usd > 0 && sameUnit(m, live.unit) ? live.usd : m.usd;
}

/** What one run costs in dollars: `amount` is seconds (lipsync, video), characters (voice) or pictures. */
export function price(m: FalModel, amount = 1, unitUsd = m.usd): number {
	switch (m.unit) {
		case "clip":
			return unitUsd + Math.max(0, Math.ceil(amount) - (m.included ?? 0)) * (m.extra ?? 0);
		case "second":
			return unitUsd * Math.max(1, amount);
		case "5s":
			return unitUsd * Math.max(1, Math.ceil(amount / 5));
		case "1k-chars":
			return (unitUsd * Math.max(1, amount)) / 1000;
		case "image":
			return unitUsd * Math.max(1, amount);
		case "voice":
			return unitUsd;
		case "minute":
			return unitUsd * Math.max(1, Math.ceil(amount / 60));
		case "tokens":
			return 0;
	}
}

/** What the reference pictures add to a picture's price (Seedream 5.0 Pro on kie: the first is free, each next 0.5 credit). */
export const refsFee = (m: Pick<FalModel, "extraRefs">, pictures: number): number => (m.extraRefs ? Math.max(0, Math.round(pictures) - m.extraRefs.free) * m.extraRefs.usd : 0);

/** «$0.20 per clip up to 40 s, then $0.005/s» — the price as a line under the model's name. */
export function priceLine(m: FalModel, unitUsd = m.usd, t: (en: string, vars?: Record<string, string | number>) => string = (en, vars) => (vars ? en.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : en)): string {
	const p = usd(unitUsd);
	switch (m.unit) {
		case "clip":
			return t("{p} per clip up to {s} s, then {e}/s", { p, s: m.included ?? 0, e: usd(m.extra ?? 0) });
		case "second":
			return t("{p}/s", { p });
		case "5s":
			return t("{p} per 5 s", { p });
		case "1k-chars":
			return t("{p} per 1,000 characters", { p });
		case "image":
			return t("{p} per picture", { p });
		case "voice":
			return t("{p} per voice", { p });
		case "minute":
			return t("{p} per minute", { p });
		case "tokens":
			return unitUsd ? t("{p} per 1M input tokens", { p }) : t("billed by tokens");
	}
}

/** A balance as a person reads it: whole cents ($25.39), never the four decimals an API reports. */
export const usdCents = (v: number): string => (Number.isFinite(v) ? `$${v.toFixed(2)}` : "$—");

/**
 * A price as it is charged: whole cents with two decimals ($0.20, $1.50), anything finer exactly, to the 0.0001 the APIs bill
 * (kie's credit is $0.005 and comes in tenths: $0.3775; fal's tokens: $0.2419/s; $0.0097/s). Never rounded to the cent, so
 * the number on a button and the number in the bill are the same.
 */
export function usd(v: number): string {
	if (!Number.isFinite(v)) return "$—";
	if (v === 0) return "$0";
	const cents = Math.round(v * 100);
	if (v >= 0.01 && Math.abs(v * 100 - cents) < 1e-6) return `$${(cents / 100).toFixed(2)}`;
	const exact = v.toFixed(v < 0.0001 ? 5 : 4).replace(/0+$/, "");
	return `$${(exact.split(".")[1] ?? "").length < 2 ? v.toFixed(2) : exact}`;
}

/** The ready voices (MiniMax system voices) offered by Voice, with the style words the pickers show. */
export const MINIMAX_VOICES: { id: string; name: string; tone: string }[] = [
	{ id: "Determined_Man", name: "Determined", tone: "Man · confident" },
	{ id: "Friendly_Person", name: "Friendly", tone: "Man · friendly" },
	{ id: "Patient_Man", name: "Patient", tone: "Man · calm" },
	{ id: "Casual_Guy", name: "Casual", tone: "Man · young" },
	{ id: "Deep_Voice_Man", name: "Deep", tone: "Man · deep" },
	{ id: "Elegant_Man", name: "Elegant", tone: "Man · smooth" },
	{ id: "Lively_Girl", name: "Lively", tone: "Woman · bright" },
	{ id: "Calm_Woman", name: "Calm", tone: "Woman · soft" },
	{ id: "Exuberant_Girl", name: "Exuberant", tone: "Woman · lively" },
	{ id: "Wise_Woman", name: "Wise", tone: "Woman · warm" },
	{ id: "Inspirational_girl", name: "Inspiring", tone: "Woman · upbeat" },
	{ id: "Sweet_Girl_2", name: "Sweet", tone: "Woman · gentle" },
];
