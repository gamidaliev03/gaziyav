// The voice platforms of WaveSpeed (27.11.2026, the owner: «выбрал минимакс — голоса минимакса в списке, выбрал елевенлабс —
// голоса от елевенлабса; чтобы не смешивались голоса между платформами»). A platform is the set of speech models that share
// their voices and their clones: ONE table that names the models, the voice parameter, the ready voices, the languages and
// whether (and for how much) a voice can be added. The pickers, the server and Claude's connector all read it; a model that
// is in no platform makes no voices here (kie.ai makes none).
// Every id, field, voice, language and price is read from the model's own public page
// (wavespeed.ai/models/<id>/llms.txt and the page's schema, 27.11.2026). Shared by page and server: no Node imports.
import { LIB_PREFIX, VOICE_LIBRARY } from "@/owngpu/voice-library";
import type { FalModel } from "../fal/models";

/** `own`: Qwen3 TTS on the user's own rented card (docs/OWN-GPU.md §10): the same model, the same kind of voices. */
export type VoicePlatformId = "qwen" | "minimax" | "eleven" | "own" | "own-chatterbox" | "own-fish";

export interface PlatformVoice {
	/** The picker's card id, and what a job is asked for (`ryan`, `mm:Calm_Woman`, `el:Roger`). */
	id: string;
	/** What the model is sent in its voice parameter. */
	voice: string;
	name: string;
	/** One line under the name in the list (none where the page says nothing about the voice). */
	tone?: string;
}

export interface VoiceClone {
	/** `sample`: the model reads the sample at every line (no separate paid step); `trained`: a voice is trained once and kept. */
	kind: "sample" | "trained";
	endpoint: string;
	/** What adding one voice costs, in dollars (0: free). */
	usd: number;
}

export interface VoicePlatform {
	id: VoicePlatformId;
	title: string;
	/** The speech models that share these voices and clones (WaveSpeed ids). */
	models: string[];
	/** The request field the voice goes in. */
	voiceParam: "voice" | "voice_id";
	/** The ready voices, exactly the ones the model's schema names; the first is where a new draft starts. */
	voices: PlatformVoice[];
	/** The language field and its words by ISO code; null: the model takes no language (it reads it from the text). */
	language: null | { param: "language" | "language_boost"; values: Record<string, string>; auto?: string };
	/** Adding a voice of one's own; null: the platform has no cloning on WaveSpeed. */
	clone: VoiceClone | null;
	/** The trending looks (a ready voice of this platform plus its sound) are offered with it. */
	looks: boolean;
	/** The least one request costs, in dollars (the page's «minimum charge»). */
	minUsd?: number;
}

export const WS_QWEN_TTS = "wavespeed-ai/qwen3-tts/text-to-speech";
export const WS_QWEN_CLONE = "wavespeed-ai/qwen3-tts/voice-clone";
export const WS_MINIMAX_TURBO = "minimax/speech-2.6-turbo";
export const WS_MINIMAX_HD = "minimax/speech-2.6-hd";
export const WS_MINIMAX_CLONE = "minimax/voice-clone";
/** What a MiniMax voice costs to train on WaveSpeed, once per voice (its page: $1.60 per successful request). */
export const WS_MINIMAX_CLONE_USD = 1.6;

// ───────────────────────── Qwen3 TTS ─────────────────────────

/** Qwen3 TTS's `voice` enum, in the order the app has always listed its ready voices (their recordings ship with the app). */
const QWEN_VOICES: PlatformVoice[] = [
	{ id: "ryan", voice: "Ryan", name: "Ryan", tone: "Man · confident" },
	{ id: "aiden", voice: "Aiden", name: "Aiden", tone: "Man · friendly" },
	{ id: "eric", voice: "Eric", name: "Eric", tone: "Man · calm" },
	{ id: "dylan", voice: "Dylan", name: "Dylan", tone: "Man · young" },
	{ id: "uncle_fu", voice: "Uncle_Fu", name: "Uncle Fu", tone: "Man · deep" },
	{ id: "vivian", voice: "Vivian", name: "Vivian", tone: "Woman · bright" },
	{ id: "serena", voice: "Serena", name: "Serena", tone: "Woman · soft" },
	{ id: "ono_anna", voice: "Ono_Anna", name: "Anna", tone: "Woman · lively" },
	{ id: "sohee", voice: "Sohee", name: "Sohee", tone: "Woman · warm" },
];

/** Qwen3 TTS's `language` enum by ISO code («auto» beside them). */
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

// ───────────────────────── MiniMax ─────────────────────────

export const MM_PREFIX = "mm:";

/** The system voice ids every MiniMax speech page names (the same 17 on 2.5, 2.6 and 2.8), men first. */
const MINIMAX_SYSTEM: Array<[voice: string, tone: string]> = [
	["Determined_Man", "Man · confident"],
	["Friendly_Person", "Man · friendly"],
	["Patient_Man", "Man · calm"],
	["Casual_Guy", "Man · young"],
	["Deep_Voice_Man", "Man · deep"],
	["Elegant_Man", "Man · smooth"],
	["Young_Knight", "Man · bold"],
	["Decent_Boy", "Boy"],
	["Lively_Girl", "Woman · bright"],
	["Calm_Woman", "Woman · soft"],
	["Exuberant_Girl", "Woman · lively"],
	["Wise_Woman", "Woman · warm"],
	["Inspirational_girl", "Woman · upbeat"],
	["Sweet_Girl_2", "Woman · gentle"],
	["Lovely_Girl", "Girl"],
	["Imposing_Manner", "Commanding"],
	["Abbess", "Woman · solemn"],
];

/** MiniMax's `language_boost` enum (2.5–2.8) by ISO code; «auto» is the field left out. */
const MINIMAX_LANGUAGE: Record<string, string> = {
	zh: "Chinese",
	yue: "Chinese,Yue",
	en: "English",
	ar: "Arabic",
	ru: "Russian",
	es: "Spanish",
	fr: "French",
	pt: "Portuguese",
	de: "German",
	tr: "Turkish",
	nl: "Dutch",
	uk: "Ukrainian",
	vi: "Vietnamese",
	id: "Indonesian",
	ja: "Japanese",
	it: "Italian",
	ko: "Korean",
	th: "Thai",
	pl: "Polish",
	ro: "Romanian",
	el: "Greek",
	cs: "Czech",
	fi: "Finnish",
	hi: "Hindi",
	bg: "Bulgarian",
	da: "Danish",
	he: "Hebrew",
	ms: "Malay",
	fa: "Persian",
	sk: "Slovak",
	sv: "Swedish",
	hr: "Croatian",
	fil: "Filipino",
	hu: "Hungarian",
	no: "Norwegian",
	sl: "Slovenian",
	ca: "Catalan",
	nn: "Nynorsk",
	ta: "Tamil",
	af: "Afrikaans",
};

// ───────────────────────── ElevenLabs ─────────────────────────

export const EL_PREFIX = "el:";

/** The preset voice names WaveSpeed's ElevenLabs pages offer for `voice_id` (the same 41 on every model; Alicia is its default). */
const ELEVEN_PRESETS = [
	"Alicia",
	"Aria",
	"Roger",
	"Sarah",
	"Laura",
	"Charlie",
	"George",
	"Callum",
	"River",
	"Liam",
	"Charlotte",
	"Alice",
	"Matilda",
	"Will",
	"Jessica",
	"Eric",
	"Chris",
	"Brian",
	"Daniel",
	"Lily",
	"Bill",
	"Adam",
	"Bella",
	"Harry",
	"Wyatt",
	"Sawyer",
	"Baxter",
	"Caleb",
	"Finley",
	"Eldrin",
	"Kaelen",
	"Jade",
	"Elara",
	"Lawrence",
	"Florence",
	"Maisie",
	"Elowen",
	"Darian",
	"Talia",
	"Warren",
	"Eddie",
];

// ───────────────────────── the table ─────────────────────────

const tts = (id: string, title: string, maker: string, note: string, usd: number): FalModel => ({
	id,
	api: "wavespeed",
	task: "tts",
	title,
	maker,
	note,
	unit: "1k-chars",
	usd,
});

/**
 * The speech models on offer, by platform. Left out on purpose: MiniMax Speech-02 (the older pair at the very prices of 2.6
 * and 2.8, with fewer languages), ElevenLabs Flash v2 and Turbo v2 (English only, at the price of their 2.5 successors) and
 * eleven-v3/timing (v3's own speech with a timing sheet the app doesn't read).
 */
export const WS_SPEECH_MODELS: FalModel[] = [
	tts(WS_QWEN_TTS, "Qwen3 TTS", "Alibaba Qwen", "Nine voices, 10 languages, your own voice for free", 0.05),
	tts("minimax/speech-2.5-turbo-preview", "MiniMax Speech 2.5 Turbo (preview)", "MiniMax", "The cheapest MiniMax, 40 languages", 0.04),
	tts("minimax/speech-2.5-hd-preview", "MiniMax Speech 2.5 HD (preview)", "MiniMax", "HD sound, 40 languages", 0.06),
	tts(WS_MINIMAX_TURBO, "MiniMax Speech 2.6 Turbo", "MiniMax", "Natural and fast, 40 languages", 0.06),
	tts("minimax/speech-2.8-turbo", "MiniMax Speech 2.8 Turbo", "MiniMax", "The newest MiniMax, fast", 0.06),
	tts(WS_MINIMAX_HD, "MiniMax Speech 2.6 HD", "MiniMax", "HD sound, 40 languages", 0.1),
	tts("minimax/speech-2.8-hd", "MiniMax Speech 2.8 HD", "MiniMax", "The newest MiniMax, HD sound", 0.1),
	tts("elevenlabs/eleven-v4-turbo", "ElevenLabs v4 Turbo", "ElevenLabs", "41 voices, tags like [whispering]", 0.04),
	tts("elevenlabs/eleven-v4", "ElevenLabs v4", "ElevenLabs", "41 voices, tags like [whispering]", 0.08),
	tts("elevenlabs/flash-v2.5", "ElevenLabs Flash v2.5", "ElevenLabs", "41 voices", 0.1),
	tts("elevenlabs/turbo-v2.5", "ElevenLabs Turbo v2.5", "ElevenLabs", "41 voices", 0.1),
	tts("elevenlabs/multilingual-v2", "ElevenLabs Multilingual v2", "ElevenLabs", "41 voices", 0.2),
	tts("elevenlabs/eleven-v3", "ElevenLabs v3", "ElevenLabs", "41 voices, tags like [pause]", 0.2),
];

const modelsOf = (prefix: string) => WS_SPEECH_MODELS.filter((m) => m.id.startsWith(prefix)).map((m) => m.id);

/** The own card's voice library as picker voices (`own:lib:<id>`; the job is sent `lib:<id>`, spoken through its sample). */
const LIBRARY_VOICES: PlatformVoice[] = VOICE_LIBRARY.map((v) => ({ id: `${LIB_PREFIX}${v.id}`, voice: `lib:${v.id}`, name: v.name, tone: v.tone }));

/** The platforms by their own names (names of products: the same in every interface language). */
const NAMES: Record<VoicePlatformId, string> = {
	qwen: "Qwen3 TTS",
	minimax: "MiniMax",
	eleven: "ElevenLabs",
	own: "Qwen3 TTS · own card",
	"own-chatterbox": "Chatterbox Multilingual · own card",
	"own-fish": "Fish Audio Drama 3 · own card",
};

// ───────────────────────── Qwen3 TTS on the own card ─────────────────────────

/** Qwen3 TTS on the user's own card: its ready voices (the CustomVoice speakers), and a voice from a sample (the Base model). */
export const OWN_TTS = "own/qwen3-tts";
export const OWN_CLONE = "own/qwen3-tts-clone";
export const OWN_VOICE_PREFIX = "own:";

export const VOICE_PLATFORMS: VoicePlatform[] = [
	{
		id: "qwen",
		title: NAMES.qwen,
		models: [WS_QWEN_TTS],
		voiceParam: "voice",
		voices: QWEN_VOICES,
		language: { param: "language", values: QWEN_LANGUAGE, auto: "auto" },
		// its page: the clone endpoint reads the sample at every line, billed as the speech itself, no fee for the voice
		clone: { kind: "sample", endpoint: WS_QWEN_CLONE, usd: 0 },
		looks: true,
		minUsd: 0.005,
	},
	{
		id: "minimax",
		title: NAMES.minimax,
		models: modelsOf("minimax/speech-"),
		voiceParam: "voice_id",
		voices: MINIMAX_SYSTEM.map(([voice, tone]) => ({ id: `${MM_PREFIX}${voice}`, voice, name: voice.replace(/_/g, " ").replace(/ 2$/, " II"), tone })),
		language: { param: "language_boost", values: MINIMAX_LANGUAGE },
		// its page: $1.60 per successful request; the trained voice works with any MiniMax Turbo or HD model
		clone: { kind: "trained", endpoint: WS_MINIMAX_CLONE, usd: WS_MINIMAX_CLONE_USD },
		looks: false,
	},
	{
		id: "eleven",
		title: NAMES.eleven,
		models: modelsOf("elevenlabs/"),
		voiceParam: "voice_id",
		voices: ELEVEN_PRESETS.map((name) => ({ id: `${EL_PREFIX}${name}`, voice: name, name })),
		// no language field on any of its pages, and no clone endpoint for it on WaveSpeed
		language: null,
		clone: null,
		looks: false,
	},
	{
		id: "own",
		title: NAMES.own,
		models: [OWN_TTS],
		voiceParam: "voice",
		// the same nine speakers as WaveSpeed's Qwen3 TTS (it hosts the same model), under ids of their own, then the own
		// card's voice library (WISHES 161: voices made from a description, each speaking through its sample)
		voices: [...QWEN_VOICES.map((v) => ({ ...v, id: `${OWN_VOICE_PREFIX}${v.id}` })), ...LIBRARY_VOICES],
		language: { param: "language", values: QWEN_LANGUAGE, auto: "auto" },
		// a voice from a sample, read at every line: the voices added for Qwen are of this very kind and speak here too
		clone: { kind: "sample", endpoint: OWN_CLONE, usd: 0 },
		looks: false,
	},
	{
		// Chatterbox Multilingual on the own card (23 languages with Russian): its built-in voice, the language by ISO code
		id: "own-chatterbox",
		title: NAMES["own-chatterbox"],
		models: ["own/chatterbox-mtl"],
		voiceParam: "voice",
		voices: [{ id: "own:chatterbox", voice: "built-in", name: "Chatterbox voice", tone: "Neutral" }, ...LIBRARY_VOICES],
		language: {
			param: "language",
			values: {
				ru: "ru",
				en: "en",
				de: "de",
				es: "es",
				fr: "fr",
				it: "it",
				pt: "pt",
				zh: "zh",
				ja: "ja",
				ko: "ko",
				ar: "ar",
				hi: "hi",
				tr: "tr",
				pl: "pl",
				nl: "nl",
			},
			auto: "auto",
		},
		// «Мои голоса» (samples) speak here too: the sample is read at every line, like Qwen3's
		clone: { kind: "sample", endpoint: "own/chatterbox-mtl-clone", usd: 0 },
		looks: false,
	},
	// (29.11: Fish Drama 3's server needs CUDA 13 / torch 2.14, which the rented cards don't run: not offered for now)
	/* {
		// wish 164: Fish Audio Drama 3 on the own card, the premium voice (a card from 48 GB): it speaks a voice from a
		// sample — «Мои голоса» and the library — with tags like [laughs] in the line
		id: "own-fish",
		title: NAMES["own-fish"],
		models: ["own/fish-drama3-clone"],
		voiceParam: "voice",
		voices: LIBRARY_VOICES,
		language: { param: "language", values: QWEN_LANGUAGE, auto: "auto" },
		clone: { kind: "sample", endpoint: "own/fish-drama3-clone", usd: 0 },
		looks: false,
	}, */
];

/**
 * Which platform's added voices a platform speaks: the own card's Qwen3 TTS reads a sample at every line exactly as
 * WaveSpeed's Qwen3 TTS does, so a voice added for one is a voice of the other (the owner: «the voices already added for
 * the Qwen platform must work here too»). Compare added voices with this, never by the platform id alone.
 */
// strict since 29.11: a clone lives only in the voice model it was made in (the owner: «чтоб физически нельзя было
// выбрать … созданный клон голоса из одного в другой»; «не перемешивай их, сделай чёткие разграничения»)
export const voiceKin = (id: VoicePlatformId | string | undefined): string | undefined => id;
export const sharesVoices = (a: VoicePlatformId | string | undefined, b: VoicePlatformId | string | undefined): boolean =>
	!!a && !!b && voiceKin(a) === voiceKin(b);

/** The platform a speech model belongs to, by its exact id; undefined: the model makes no voices here. */
export const platformOf = (modelId: string | undefined): VoicePlatform | undefined =>
	modelId ? VOICE_PLATFORMS.find((p) => p.models.includes(modelId)) : undefined;
export const platformById = (id: string | undefined): VoicePlatform | undefined => VOICE_PLATFORMS.find((p) => p.id === id);
export const isPlatformId = (id: unknown): id is VoicePlatformId => VOICE_PLATFORMS.some((p) => p.id === id);

/** The platform whose ready list holds this voice id (a ready voice belongs to exactly one). */
export const platformOfVoice = (voiceId: string | undefined): VoicePlatform | undefined =>
	voiceId ? VOICE_PLATFORMS.find((p) => p.voices.some((v) => v.id === voiceId)) : undefined;

/** The ready voices a speech model offers (its platform's); none for a model that makes no voices. */
export const readyVoicesOf = (modelId: string | undefined): PlatformVoice[] => platformOf(modelId)?.voices ?? [];

/** The first ready voice of a model: where a new draft starts, and where a voice that can't stay goes. */
export const firstVoiceOf = (modelId: string | undefined): string => (platformOf(modelId) ?? VOICE_PLATFORMS[0]).voices[0].id;

/** What adding a voice costs with this speech model (null: its platform can't clone). */
export const clonePriceOf = (modelId: string | undefined): number | null => platformOf(modelId)?.clone?.usd ?? null;

/**
 * What a text of `chars` characters costs on a speech model: by characters, never under the platform's minimum charge
 * (Qwen3 TTS: $0.005 a request — a 20-character line costs that, not a tenth of a cent).
 */
export function speechUsd(model: Pick<FalModel, "id" | "usd">, chars: number, unitUsd = model.usd): number {
	const byChars = (unitUsd * Math.max(1, chars)) / 1000;
	return Math.max(platformOf(model.id)?.minUsd ?? 0, byChars);
}
