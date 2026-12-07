// Verified model schemas and charging rules from WaveSpeed's public model pages.
import type { FalModel } from "@/fal/models";

export const PAID_QWEN_TTS = "wavespeed-ai/qwen3-tts/text-to-speech";
export const PAID_QWEN_CLONE = "wavespeed-ai/qwen3-tts/voice-clone";
export const PAID_QWEN_DESIGN = "wavespeed-ai/qwen3-tts/voice-design";
export const PAID_SYNC_2 = "sync/lipsync-2";
export const PAID_SYNC_3 = "sync/lipsync-3";

export const PAID_SPEECH_MODELS: FalModel[] = [
	{ id: PAID_QWEN_TTS, api: "wavespeed", task: "tts", title: "Qwen3 TTS · WaveSpeed", maker: "Alibaba Qwen", note: "Text to speech", unit: "1k-chars", usd: 0.05 },
	{ id: PAID_QWEN_CLONE, api: "wavespeed", task: "clone", title: "Qwen3 voice clone · WaveSpeed", maker: "Alibaba Qwen", note: "Text to speech from your voice sample", unit: "voice", usd: 0 },
	{ id: PAID_SYNC_2, api: "wavespeed", task: "lipsync", title: "Sync Lipsync 2", maker: "Sync", note: "Match a video to the speech", unit: "second", usd: 0.05, wholeSeconds: true, maxSeconds: 120, lipFor: ["draft", "short"] },
	{ id: PAID_SYNC_3, api: "wavespeed", task: "lipsync", title: "Sync Lipsync 3", maker: "Sync", note: "Match a video to the speech", unit: "second", usd: 0.135, wholeSeconds: true, lipFor: ["quality"] },
];

export const PAID_SPEECH_DEFAULTS = { tts: PAID_QWEN_TTS, clone: PAID_QWEN_CLONE, lipsync: PAID_SYNC_2 };

export function paidSyncSeconds(endpoint: string, video: number, audio: number, mode?: string): number {
	if (endpoint === PAID_SYNC_3) return audio;
	if (mode === "silence") return Math.max(video, audio);
	if (mode === "loop" || mode === "bounce" || mode === "remap") return audio;
	return Math.min(video, audio);
}
