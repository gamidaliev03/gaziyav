// Pure Qwen speech request builder shared with the browser edition. Execution goes through the caller's Modal provider.
import { WS_SPEECH_MAX_CHARS, wsSpeechRequest } from "../wavespeed/catalog";
import { langByWord } from "./model-voices";
import type { FalModel } from "./models";

export const READY_TO_QWEN: Record<string, string> = { ryan: "Ryan", aiden: "Aiden", eric: "Eric", dylan: "Dylan", uncle_fu: "Uncle_Fu", vivian: "Vivian", serena: "Serena", ono_anna: "Ono_Anna", sohee: "Sohee" };
export const QWEN_LANG: Record<string, string> = { Russian: "Russian", English: "English", Chinese: "Chinese", Spanish: "Spanish", French: "French", German: "German", Italian: "Italian", Japanese: "Japanese", Korean: "Korean", Portuguese: "Portuguese" };

/** The established card ids, with or without the legacy `own:` prefix, map only to their actual Qwen speaker. */
export function falReadyVoice(id: string | undefined, qwen: boolean, eleven = false): string | null {
	if (!id || !qwen || eleven) return null;
	return READY_TO_QWEN[id] ?? READY_TO_QWEN[id.replace(/^own:/, "")] ?? null;
}

export interface FalSpeech {
	text: string;
	/** A Qwen speaker name or an uploaded Modal sample handle. */
	voiceId: string;
	cloned?: boolean;
	referenceText?: string;
	language?: string;
	style?: string;
	speed?: number;
}

export function falSpeechRequest(model: Pick<FalModel, "id">, s: FalSpeech): { endpoint: string; input: Record<string, unknown>; expectSeconds: number } {
	return wsSpeechRequest(model, {
		text: s.text.trim().slice(0, WS_SPEECH_MAX_CHARS),
		voice: s.voiceId,
		cloned: s.cloned,
		referenceText: s.referenceText,
		iso: langByWord(s.language)?.code ?? s.language,
		style: s.style,
		speed: s.speed,
	});
}
