// Generative media comes only from the bundled Modal registry. Legacy fal/kie/wavespeed names remain in the
// public types for saved projects and callers; the separate OpenAI-compatible text-agent catalog is not media routing.
import { WS_LLM_DEFAULT, WS_MODELS } from "../wavespeed/catalog";
import { platformOf } from "../wavespeed/voice-platforms";
import { PAID_SPEECH_DEFAULTS, PAID_SPEECH_MODELS } from "../wavespeed/paid-speech";
import { MODAL_CLONE, MODAL_TTS, modalSpeechEstimateUsd, modalTableModels } from "../modal/models";
import { modalGenAsFal } from "../modal/gen-catalog";
import { wsCatalog } from "../wavespeed/gen-catalog";
import type { AiApi, Keys } from "./video";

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
export type PriceUnit = "clip" | "second" | "5s" | "1k-chars" | "image" | "speech" | "voice" | "minute" | "tokens";

export interface FalModel {
	/** Modal model id (or an OpenAI-compatible text model id for the separate agent catalog). */
	id: string;
	task: FalTask;
	title: string;
	/** Who made it, as fal lists it. */
	maker: string;
	note: string;
	unit: PriceUnit;
	/** US dollars per unit (for "clip": the first `included` seconds). */
	usd: number;
	/** Per-second providers may round fractional length up to the next second. */
	wholeSeconds?: boolean;
	/** "clip": seconds the clip price covers; the rest is `extra` per second. */
	included?: number;
	extra?: number;
	/** Lipsync: the longest source clip (seconds) the model takes. */
	maxSeconds?: number;
	minSeconds?: number;
	/** Video: the picture-to-video endpoint (`id` is the text-to-video one); `needsImage` = picture-to-video only. */
	i2v?: string;
	needsImage?: boolean;
	/** Legacy routing metadata; every generative-media row produced here uses Modal. */
	api?: "kie" | "argo" | "wavespeed" | "own" | "modal";
	/** Pictures: reference pictures past `free` cost `usd` each on top of the price of the picture. */
	extraRefs?: { free: number; usd: number };
	/** Lipsync: what the model is for, as keys the page translates (the ladder; studio/server/lip-ladder.ts). */
	lipFor?: string[];
	/** Lipsync: the shortest side it takes, in pixels. */
	minSide?: number;
}

/** Empty compatibility tables: hosted media is not offered or executed here. */
export const FAL_MODELS: FalModel[] = [];
export const KIE_MODELS: FalModel[] = [];
export const ARGO_MODELS: FalModel[] = [];

export const WS_TASKS: FalTask[] = ["tts", "clone", "lipsync", "llm"];
export const FAL_ONLY: FalTask[] = WS_TASKS;

/** Legacy pure request-builder lookup; Modal image models use their own schema instead. */
export const IMAGE_EDIT: Record<string, string> = {};

export const FAL_DEFAULTS: Record<FalTask, string> = {
	lipsync: PAID_SPEECH_DEFAULTS.lipsync,
	tts: PAID_SPEECH_DEFAULTS.tts,
	clone: PAID_SPEECH_DEFAULTS.clone,
	image: wsCatalog("wavespeed").find((m) => m.kind === "image")?.id ?? "wavespeed-ai/flux-dev",
	video: wsCatalog("wavespeed").find((m) => m.kind === "video" && m.mode === "text")?.id ?? "wavespeed-ai/wan-2.1/t2v-480p",
	llm: WS_LLM_DEFAULT,
};

/** The API a model runs on. All media defaults to WaveSpeed. */
export const apiOf = (m: Pick<FalModel, "api"> | undefined): AiApi => m?.api ?? "wavespeed";

/** One comparable amount per task: a second of video, a picture, 1,000 characters, a 10 s piece (lipsync). */
const UNIT_AMOUNT: Partial<Record<FalTask, number>> = { video: 1, image: 1, tts: 1000, lipsync: 10, clone: 30 };

/** What a model costs for that amount: the number lists are sorted by. A price that isn't known is last (Infinity). */
export function comparable(m: FalModel, unitUsd = m.usd): number {
	const v = m.unit === "tokens" ? unitUsd : price(m, UNIT_AMOUNT[m.task] ?? 1, unitUsd);
	return v > 0 && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
}

/** Cheapest first; equal prices keep the registry's order. */
export const byPrice = <T,>(list: T[], of: (m: T) => number): T[] => [...list].sort((a, b) => of(a) - of(b) || 0);

/** One WaveSpeed catalog for every media task. The text-agent catalog remains separate from media generation. */
export function modelsFor(task: FalTask, keys?: Keys): FalModel[] {
	if (task === "llm") return WS_MODELS.filter((m) => m.task === "llm");
	const backend = keys?.backend ?? "wavespeed";
	if (backend === "wavespeed" && task in PAID_SPEECH_DEFAULTS) {
		return byPrice(PAID_SPEECH_MODELS.filter((m) => m.task === task), comparable);
	}
	const media = backend === "wavespeed" ? wsCatalog("wavespeed").map(modalGenAsFal) : [...modalTableModels(), ...wsCatalog().map(modalGenAsFal)];
	return byPrice(media.filter((m) => m.task === task), (m) => comparable(m));
}
export const falModel = (id: string | undefined): FalModel | undefined => {
	if (!id) return undefined;
	const bundled = PAID_SPEECH_MODELS.find((m) => m.id === id) ?? WS_MODELS.find((m) => m.task === "llm" && m.id === id) ?? [...modalTableModels(), ...wsCatalog().map(modalGenAsFal)].find((m) => m.id === id);
	if (bundled) return bundled;
	const wave = wsCatalog("wavespeed").find((m) => m.id === id);
	return wave ? modalGenAsFal(wave) : undefined;
};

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

/** The saved model pick for a task, or its Modal default. Legacy ids no longer present in the registry fall back to that default. */
export function chosenModel(task: FalTask, choices: Partial<Record<FalTask, string>> | undefined, keys?: Keys): FalModel {
	// The clone follows the voice model's platform: Qwen reads the sample at every line, MiniMax trains a voice once. A
	// platform that can't clone (ElevenLabs) has no clone model: callers ask platformOf(model).clone first; the Qwen row
	// stands in here only so the answer is always a model.
	if (task === "clone") {
		const model = falModel(platformOf(chosenModel("tts", choices, keys).id)?.clone?.endpoint ?? PAID_SPEECH_DEFAULTS.clone);
		if (!model) throw new Error("No voice-cloning model is available.");
		return model;
	}
	const backend = keys?.backend ?? "wavespeed";
	const paidDefault = backend === "wavespeed" && task in PAID_SPEECH_DEFAULTS
		? PAID_SPEECH_DEFAULTS[task as keyof typeof PAID_SPEECH_DEFAULTS]
		: undefined;
	const paidGeneration = backend === "wavespeed" && (task === "image" || task === "video");
	const fallback = paidGeneration ? modelsFor(task, { ...keys, kie: keys?.kie ?? false, backend })[0] : falModel(paidDefault ?? FAL_DEFAULTS[task]) ?? modelsFor(task, { ...keys, kie: keys?.kie ?? false, backend })[0];
	if (!fallback) throw new Error(`No ${task} model is available.`);
	const picked = pickOf(task, choices);
	if (task !== "llm" && picked && picked.api !== backend) return fallback;
	return picked ?? fallback;
}

/** The speech model an added voice speaks with: the picked voice model itself (a voice belongs to its platform). */
export const cloneTts = (choices: Partial<Record<FalTask, string>> | undefined, keys?: Keys): FalModel => chosenModel("tts", choices, keys);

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
			return unitUsd * Math.max(1, m.wholeSeconds ? Math.ceil(amount) : amount);
		case "5s":
			return unitUsd * Math.max(1, Math.ceil(amount / 5));
		case "1k-chars":
			return (unitUsd * Math.max(1, amount)) / 1000;
		case "speech":
			return modalSpeechEstimateUsd(amount);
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
		case "speech":
			return t("≈ {p} per short line", { p });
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
