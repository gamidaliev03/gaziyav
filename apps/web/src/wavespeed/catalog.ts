// WaveSpeed's models as Gaziyav offers them (22.11.2026, the owner's split of the paid APIs):
//   · WaveSpeed: voices (speech, clones), lipsync and the text model (translation, scripts);
//   · kie.ai: the cheap generators, pictures and video (src/kie/catalog.ts).
// Each id, field, option and price here is read from the model's own page (wavespeed.ai/models/<id>/llms.txt). A model
// whose fields couldn't be read isn't here. The speech models, their voices, languages and clones are one table of their
// own (voice-platforms.ts, read 27.11.2026). Shared by the page (pickers, prices) and the server (the calls): no Node imports.
import type { FalModel } from "../fal/models";
import { platformOf, WS_MINIMAX_CLONE, WS_MINIMAX_CLONE_USD, WS_QWEN_CLONE, WS_SPEECH_MODELS } from "./voice-platforms";

export { WS_MINIMAX_CLONE, WS_MINIMAX_CLONE_USD, WS_MINIMAX_HD, WS_MINIMAX_TURBO, WS_QWEN_CLONE, WS_QWEN_TTS } from "./voice-platforms";
export const WS_LATENTSYNC = "bytedance/latentsync";
export const WS_LLM_DEFAULT = "deepseek/deepseek-v4-flash";

export const WS_MODELS: FalModel[] = [
	// Voice (text → speech): Qwen3 TTS, MiniMax and ElevenLabs; the voices a model offers are its platform's own
	...WS_SPEECH_MODELS,
	// Adding a voice, by the voice model's platform. Qwen reads the sample at every line (no separate step, no fee);
	// MiniMax trains a voice once ($1.60) and keeps it; ElevenLabs has no cloning on WaveSpeed
	{ id: WS_QWEN_CLONE, api: "wavespeed", task: "clone", title: "Qwen3 voice clone", maker: "Alibaba Qwen", note: "Your voice from a sample, no fee: it is part of the speech price", unit: "voice", usd: 0 },
	{ id: WS_MINIMAX_CLONE, api: "wavespeed", task: "clone", title: "MiniMax Voice Clone", maker: "MiniMax", note: "Once per voice; it speaks on every MiniMax model afterwards", unit: "voice", usd: WS_MINIMAX_CLONE_USD },
	// Lipsync (video + speech → the same video with new lips)
	{ id: WS_LATENTSYNC, api: "wavespeed", task: "lipsync", title: "LatentSync", maker: "ByteDance", note: "Good lips for cents", unit: "5s", usd: 0.15, lipFor: ["draft", "frontal"] },
	{ id: "veed/lipsync-v2", api: "wavespeed", task: "lipsync", title: "VEED Lipsync 2", maker: "VEED", note: "Realistic, billed by the length of the speech", unit: "second", usd: 0.075, lipFor: ["sample", "short"] },
	{ id: "sync/lipsync-2", api: "wavespeed", task: "lipsync", title: "Sync lipsync-2", maker: "Sync Labs", note: "The reference for real footage: head turns, close-ups", unit: "second", usd: 0.05, maxSeconds: 120, lipFor: ["real_footage", "head_turns", "close_ups"] },
	// The text model (translation of the dub, scripts): WaveSpeed's OpenAI-compatible LLM API, billed by tokens
	{ id: WS_LLM_DEFAULT, api: "wavespeed", task: "llm", title: "DeepSeek V4 Flash", maker: "DeepSeek", note: "Very cheap, good Russian", unit: "tokens", usd: 0.2 },
	{ id: "qwen/qwen3.8-flash", api: "wavespeed", task: "llm", title: "Qwen 3.8 Flash", maker: "Alibaba Qwen", note: "Cheap and quick", unit: "tokens", usd: 0.3 },
];

// ───────────────────────── speech ─────────────────────────

/** The styles of the ready voices as MiniMax's `emotion` (its enum: happy, sad, angry, fearful, disgusted, surprised, neutral). */
const EMOTION: Record<string, string> = { energetic: "happy", calm: "neutral", serious: "neutral", neutral: "neutral" };

/** The longest text one request carries here (every offered model takes at least this much). */
export const WS_SPEECH_MAX_CHARS = 5000;

export interface WsSpeech {
	text: string;
	/** What the model's voice field gets: a ready voice as the platform names it, a trained voice id, or (a `sample` voice) the sample's link. */
	voice: string;
	/** The voice is one the user added: on a platform that reads the sample at every line, `voice` is the sample's link. */
	cloned?: boolean;
	/** What the sample says (a `sample` voice follows it closer with the words). */
	referenceText?: string;
	/** ISO code of the language to speak; none: the model's own detection. */
	iso?: string;
	style?: string;
	speed?: number;
}

/**
 * The request one WaveSpeed speech model gets for a text, and how long it usually takes: exactly the fields its page names,
 * the voice in the platform's own voice parameter. A model of no platform has no request (the caller refused it before).
 */
export function wsSpeechRequest(model: Pick<FalModel, "id">, s: WsSpeech): { endpoint: string; input: Record<string, unknown>; expectSeconds: number } {
	const platform = platformOf(model.id);
	if (!platform) throw new Error(`No speech request for ${model.id}`);
	const text = s.text.trim().slice(0, WS_SPEECH_MAX_CHARS);
	const word = s.iso ? platform.language?.values[s.iso.toLowerCase()] : undefined;
	if (platform.id === "qwen") {
		const language = word ?? platform.language?.auto ?? "auto";
		if (s.cloned && platform.clone?.kind === "sample")
			return { endpoint: platform.clone.endpoint, input: { audio: s.voice, text, language, ...(s.referenceText?.trim() ? { reference_text: s.referenceText.trim() } : {}) }, expectSeconds: 8 + text.length / 25 };
		return { endpoint: model.id, input: { text, language, voice: s.voice, ...(s.style && s.style !== "neutral" ? { style_instruction: s.style } : {}) }, expectSeconds: 6 + text.length / 25 };
	}
	if (platform.id === "minimax")
		return {
			endpoint: model.id,
			input: {
				text,
				voice_id: s.voice,
				...(s.speed && s.speed !== 1 ? { speed: Math.min(2, Math.max(0.5, s.speed)) } : {}),
				...(s.style && EMOTION[s.style] ? { emotion: EMOTION[s.style] } : {}),
				...(word ? { language_boost: word } : {}),
				format: "mp3",
			},
			expectSeconds: 5 + text.length / 60,
		};
	// ElevenLabs: the text and the voice, nothing else (no language and no speed on its pages)
	return { endpoint: model.id, input: { text, voice_id: s.voice }, expectSeconds: 5 + text.length / 60 };
}

/**
 * A MiniMax voice id of our own making, by WaveSpeed's rule: at least 8 characters, letters and digits, a letter first.
 * The digits are always there (a seed of hex letters alone had none).
 */
export function wsCloneVoiceId(seed: string): string {
	const body = seed.replace(/[^a-z0-9]/gi, "").slice(0, 10);
	return `Gz${body}${String(Date.now()).slice(-9)}`;
}

/** MiniMax's preview model names (its clone page's `model` enum): the picked speech model's own short name. */
const MINIMAX_PREVIEW = ["speech-02-hd", "speech-02-turbo", "speech-2.5-hd-preview", "speech-2.5-turbo-preview", "speech-2.6-hd", "speech-2.6-turbo", "speech-2.8-hd", "speech-2.8-turbo"];

/** The clone request: the sample's link, our voice id, and a short preview spoken on the picked MiniMax model. */
export function wsMinimaxCloneInput(audio: string, customVoiceId: string, speechModelId?: string): Record<string, unknown> {
	const short = String(speechModelId ?? "").replace(/^minimax\//, "");
	return { audio, custom_voice_id: customVoiceId, model: MINIMAX_PREVIEW.includes(short) ? short : "speech-2.6-turbo", need_noise_reduction: true, need_volume_normalization: true, text: "Ok." };
}

// ───────────────────────── lipsync ─────────────────────────

export interface WsLipOptions {
	/** Sync's mode for a speech longer or shorter than the video. */
	syncMode?: string;
}

/** The lipsync request: every WaveSpeed lipsync model takes `video` and `audio` links; Sync has its length mode. */
export function wsLipsyncInput(endpoint: string, video: string, audio: string, o: WsLipOptions = {}): Record<string, unknown> {
	return endpoint.startsWith("sync/") ? { video, audio, sync_mode: o.syncMode ?? "cut_off" } : { video, audio };
}

