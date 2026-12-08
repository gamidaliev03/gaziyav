// Compatibility catalog for the app's legacy WaveSpeed-named exports. Media now comes from the bundled Modal registry;
// only the separate OpenAI-compatible text models remain WaveSpeed API entries. Shared by page and server: no Node imports.
import type { FalModel } from "../fal/models";
import { modalTableModels } from "../modal/models";
import { platformOf, readyVoiceOn, WS_QWEN_CLONE, WS_SPEECH_MODELS } from "./voice-platforms";
import { voiceDesignInfo } from "./voice-design";
import { VOICE_REFUSALS } from "./voice-rules";
import { PAID_QWEN_DESIGN, PAID_SYNC_2, PAID_SYNC_3 } from "./paid-speech";

export { WS_QWEN_CLONE, WS_QWEN_TTS } from "./voice-platforms";
export const WS_LATENTSYNC = "modal/latentsync-1.6";
export const MODAL_TBDUB = "modal/tbdub-teacher";
export const WS_LLM_DEFAULT = "deepseek/deepseek-v4-flash";

// modalTableModels() reads src/modal/models.json and filters hidden rows. TBDub is therefore offered only when its real,
// visible registry row exists; no Chatterbox or avatar entry is synthesized here.
const modalMedia = modalTableModels();
const modalClone = modalMedia.find((m) => m.id === WS_QWEN_CLONE && m.task === "clone");
const modalLipsync = modalMedia.filter((m) => m.task === "lipsync" && (m.id === WS_LATENTSYNC || m.id === MODAL_TBDUB));

export const WS_MODELS: FalModel[] = [
	...WS_SPEECH_MODELS,
	...(modalClone ? [modalClone] : []),
	...modalLipsync,
	{ id: WS_LLM_DEFAULT, api: "wavespeed", task: "llm", title: "DeepSeek V4 Flash", maker: "DeepSeek", note: "Very cheap, good Russian", unit: "tokens", usd: 0.2 },
	{ id: "qwen/qwen3.8-flash", api: "wavespeed", task: "llm", title: "Qwen 3.8 Flash", maker: "Alibaba Qwen", note: "Cheap and quick", unit: "tokens", usd: 0.3 },
];

// ───────────────────────── speech ─────────────────────────

/** The longest text one speech request carries. */
export const WS_SPEECH_MAX_CHARS = 5000;

export interface WsSpeech {
	text: string;
	/** A ready voice name, or the uploaded sample handle for a sample-based clone. */
	voice: string;
	cloned?: boolean;
	referenceText?: string;
	iso?: string;
	style?: string;
	speed?: number;
}

/**
 * Qwen's legacy wire shape, accepted by Modal: preset/design uses `text` + `voice_id` (with optional language/style),
 * while a sample clone uses `audio` + `text` + `language` + optional `reference_text`. No fal/kie/Modal-internal params
 * are introduced at this seam.
 */
export function wsSpeechRequest(model: Pick<FalModel, "id">, s: WsSpeech): { endpoint: string; input: Record<string, unknown>; expectSeconds: number } {
	const platform = platformOf(model.id);
	if (!platform) throw new Error(`No speech request for ${model.id}`);
	const text = s.text.trim().slice(0, WS_SPEECH_MAX_CHARS);
	const word = s.iso ? platform.language?.values[s.iso.toLowerCase()] : undefined;
	if (platform.id === "wavespeed-qwen") {
		const language = word ?? platform.language?.auto ?? "auto";
		const style = s.style?.trim();
		const expectSeconds = 8 + text.length / 25;
		if (s.cloned) {
			if (s.voice && !/^https:\/\//i.test(s.voice)) throw new Error("Use a WaveSpeed audio upload for this saved voice.");
			return {
				endpoint: platform.clone!.endpoint,
				input: { audio: s.voice, text, language, ...(s.referenceText?.trim() ? { reference_text: s.referenceText.trim() } : {}) },
				expectSeconds,
			};
		}
		const design = voiceDesignInfo(s.voice);
		if (design) {
			return {
				endpoint: PAID_QWEN_DESIGN,
				input: { text, language, voice_description: style && style !== "neutral" ? `${design.instruct} ${style}` : design.instruct },
				expectSeconds,
			};
		}
		const speaker = readyVoiceOn(platform, s.voice);
		if (!speaker) throw new Error(VOICE_REFUSALS.unknown(s.voice, platform.title));
		return { endpoint: model.id, input: { text, language, voice: speaker.voice, ...(style && style !== "neutral" ? { style_instruction: style } : {}) }, expectSeconds };
	}
	if ((platform.id === "qwen" || platform.id === "own") && platform.clone?.kind === "sample") {
		const language = word ?? platform.language?.auto ?? "auto";
		if (s.cloned)
			return { endpoint: platform.clone.endpoint, input: { audio: s.voice, text, language, ...(s.referenceText?.trim() ? { reference_text: s.referenceText.trim() } : {}) }, expectSeconds: 8 + text.length / 25 };
		return {
			endpoint: model.id,
			input: {
				text,
				voice_id: s.voice,
				...(voiceDesignInfo(s.voice) ? { tts_mode: "design" } : {}),
				...(s.iso ? { language } : {}),
				...(s.style && s.style !== "neutral" ? { style_instruction: s.style } : {}),
			},
			expectSeconds: 6 + text.length / 25,
		};
	}
	// Legacy own-card speech ids keep their old request shape; unsupported hosted platforms never reach this branch.
	return { endpoint: model.id, input: { text, voice_id: s.voice }, expectSeconds: 5 + text.length / 60 };
}

// ───────────────────────── lipsync ─────────────────────────

export interface WsLipOptions {
	syncMode?: string;
}

/** Legacy WaveSpeed lipsync requests; Modal itself is sent the direct `{video, audio}` handles in fal/lipsync.ts. */
export function wsLipsyncInput(endpoint: string, video: string, audio: string, o: WsLipOptions = {}): Record<string, unknown> {
	return endpoint !== PAID_SYNC_3 && (endpoint === PAID_SYNC_2 || endpoint.startsWith("sync/")) ? { video, audio, sync_mode: o.syncMode ?? "cut_off" } : { video, audio };
}
