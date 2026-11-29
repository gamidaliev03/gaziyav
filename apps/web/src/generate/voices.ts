// Qwen3 TTS's ready voices (their short recordings ship with the app, Resources/voices), as the platform table names them
// (wavespeed/voice-platforms.ts): the trending looks are built on them, and the voice effects' samples speak in the first.
// The voices a picker lists are the picked voice model's own (generate/service-voices.ts), these only under Qwen3 TTS.
import { VOICE_PLATFORMS } from "@/wavespeed/voice-platforms";

export const VOICES: Array<{ id: string; name: string; tone: string }> = (VOICE_PLATFORMS.find((p) => p.id === "qwen")?.voices ?? []).map((v) => ({ id: v.id, name: v.name, tone: v.tone ?? "" }));
