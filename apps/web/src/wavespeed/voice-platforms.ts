// Qwen3 TTS on Modal: nine preset voices and sample-based «My voices». Legacy platform ids remain in saved records only.
// Shared by page and server: no Node imports.
import { MODAL_CLONE, MODAL_TTS, modalSpeechEstimateUsd, modalTableModels } from "../modal/models";
import type { FalModel } from "../fal/models";
import { PAID_QWEN_CLONE, PAID_QWEN_TTS } from "./paid-speech";

export type VoicePlatformId = "qwen" | "minimax" | "eleven" | "own" | "own-chatterbox" | "own-fish" | "wavespeed-qwen";

export interface PlatformVoice {
	/** The picker's stable card id; `voice` is Qwen's speaker name. */
	id: string;
	voice: string;
	name: string;
	tone?: string;
}

export interface VoiceClone {
	/** Modal reads the sample for every speech job; no standalone training call. */
	kind: "sample" | "trained";
	endpoint: string;
	usd: number;
}

export interface VoicePlatform {
	id: VoicePlatformId;
	title: string;
	models: string[];
	voiceParam: "voice" | "voice_id";
	voices: PlatformVoice[];
	language: null | { param: "language" | "language_boost"; values: Record<string, string>; auto?: string };
	clone: VoiceClone | null;
	looks: boolean;
	minUsd?: number;
}

export const WS_QWEN_TTS = MODAL_TTS;
export const WS_QWEN_CLONE = MODAL_CLONE;
export const MM_PREFIX = "mm:";
export const EL_PREFIX = "el:";

const QWEN_VOICES: PlatformVoice[] = [
	{ id: "own:ryan", voice: "Ryan", name: "Ryan", tone: "Man · confident" },
	{ id: "own:aiden", voice: "Aiden", name: "Aiden", tone: "Man · friendly" },
	{ id: "own:eric", voice: "Eric", name: "Eric", tone: "Man · calm" },
	{ id: "own:dylan", voice: "Dylan", name: "Dylan", tone: "Man · young" },
	{ id: "own:uncle_fu", voice: "Uncle_Fu", name: "Uncle Fu", tone: "Man · deep" },
	{ id: "own:vivian", voice: "Vivian", name: "Vivian", tone: "Woman · bright" },
	{ id: "own:serena", voice: "Serena", name: "Serena", tone: "Woman · soft" },
	{ id: "own:ono_anna", voice: "Ono_Anna", name: "Anna", tone: "Woman · lively" },
	{ id: "own:sohee", voice: "Sohee", name: "Sohee", tone: "Woman · warm" },
];

const QWEN_LANGUAGE: Record<string, string> = {
	zh: "Chinese",
	en: "English",
	de: "German",
	it: "Italian",
	pt: "Portuguese",
	es: "Spanish",
	ja: "Japanese",
	ko: "Korean",
	fr: "French",
	ru: "Russian",
};

export const WS_SPEECH_MODELS: FalModel[] = modalTableModels().filter((m) => m.id === MODAL_TTS);

export const OWN_TTS = "own/qwen3-tts";
export const OWN_CLONE = "own/qwen3-tts-clone";
export const OWN_VOICE_PREFIX = "own:";

export const VOICE_PLATFORMS: VoicePlatform[] = [
	{
		id: "own",
		title: "Qwen3 TTS",
		models: [MODAL_TTS, OWN_TTS],
		voiceParam: "voice_id",
		voices: QWEN_VOICES,
		language: { param: "language", values: QWEN_LANGUAGE, auto: "auto" },
		clone: { kind: "sample", endpoint: MODAL_CLONE, usd: 0 },
		looks: true,
	},
	{
		id: "wavespeed-qwen",
		title: "Qwen3 TTS · WaveSpeed",
		models: [PAID_QWEN_TTS],
		voiceParam: "voice",
		voices: QWEN_VOICES,
		language: { param: "language", values: QWEN_LANGUAGE, auto: "auto" },
		clone: { kind: "sample", endpoint: PAID_QWEN_CLONE, usd: 0 },
		looks: true,
		minUsd: 0.005,
	},
];

const SAVED_PLATFORM_IDS = new Set<VoicePlatformId>(["qwen", "minimax", "eleven", "own", "own-chatterbox", "own-fish", "wavespeed-qwen"]);

/** Qwen samples saved under either old platform id are read by the same Modal model. Other legacy services stay distinct. */
export const voiceKin = (id: VoicePlatformId | string | undefined): string | undefined => (id === "qwen" || id === "own" ? "modal-qwen" : id);
export const sharesVoices = (a: VoicePlatformId | string | undefined, b: VoicePlatformId | string | undefined): boolean => !!a && !!b && voiceKin(a) === voiceKin(b);

export const platformOf = (modelId: string | undefined): VoicePlatform | undefined => (modelId ? VOICE_PLATFORMS.find((p) => p.models.includes(modelId)) : undefined);
/** `qwen` was the hosted id of the same Qwen model; old add-voice calls migrate to the one Modal platform. */
export const platformById = (id: string | undefined): VoicePlatform | undefined => (id === "qwen" ? VOICE_PLATFORMS[0] : VOICE_PLATFORMS.find((p) => p.id === id));
export const isPlatformId = (id: unknown): id is VoicePlatformId => typeof id === "string" && SAVED_PLATFORM_IDS.has(id as VoicePlatformId);
export const platformOfVoice = (voiceId: string | undefined): VoicePlatform | undefined => (voiceId ? VOICE_PLATFORMS.find((p) => p.voices.some((v) => v.id === voiceId)) : undefined);
export const readyVoicesOf = (modelId: string | undefined): PlatformVoice[] => platformOf(modelId)?.voices ?? [];
export const firstVoiceOf = (modelId: string | undefined): string => (platformOf(modelId) ?? VOICE_PLATFORMS[0]).voices[0].id;
export const clonePriceOf = (modelId: string | undefined): number | null => platformOf(modelId)?.clone?.usd ?? null;

/** Older projects saved the Qwen speaker tag or bare slug instead of its picker id. */
export function readyVoiceOn(platform: VoicePlatform, id: string): PlatformVoice | undefined {
	const legacyId = `${OWN_VOICE_PREFIX}${id.toLowerCase()}`;
	return platform.voices.find((voice) => voice.id === id || voice.voice === id || voice.id === legacyId);
}

/** Estimate only. A completed Modal run's real `usd` replaces it in the ledger. */
export function speechUsd(model: Pick<FalModel, "id" | "usd">, chars: number, unitUsd = model.usd): number {
	if (model.id === MODAL_TTS || model.id === OWN_TTS) return modalSpeechEstimateUsd(chars);
	const byChars = (unitUsd * Math.max(1, chars)) / 1000;
	return Math.max(platformOf(model.id)?.minUsd ?? 0, byChars);
}
