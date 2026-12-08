import type { TimelineElement } from "@/timeline";
import { neuralEffect, voiceName } from "./catalog";

const SOUND_SECTIONS = {
	voiceEnhance: "audio.enhanceVoice",
	voiceChange: "audio.voiceChanger",
	separate: "audio.separate",
} as const;

export function soundStepHome(effectId: string | undefined, type: TimelineElement["type"]): string | undefined {
	if (!effectId || (type !== "video" && type !== "audio")) return undefined;
	const family = neuralEffect(effectId)?.family;
	if (family !== "voiceEnhance" && family !== "voiceChange" && family !== "separate") return undefined;
	return `${SOUND_SECTIONS[family]}@${type === "video" ? "audio" : "basic"}`;
}

export function soundStepPreset(effectId: string | undefined, params: Record<string, unknown> | undefined): string | undefined {
	if (effectId === "ai.voiceChange" && typeof params?.voice === "string") return voiceName(params.voice);
	return undefined;
}
