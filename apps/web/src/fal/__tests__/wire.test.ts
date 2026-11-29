import { describe, expect, test } from "bun:test";
import { lipsyncInput, minimaxSpeechInput, qwenSpeechInput, qwenTokens } from "../wire";

describe("what fal gets", () => {
	test("lipsync: each family's own length field", () => {
		expect(lipsyncInput("fal-ai/latentsync", "v", "a")).toEqual({ video_url: "v", audio_url: "a", loop_mode: "loop" });
		expect(lipsyncInput("fal-ai/sync-lipsync/v2", "v", "a")).toEqual({ video_url: "v", audio_url: "a", sync_mode: "cut_off" });
		expect(lipsyncInput("veed/lipsync", "v", "a")).toEqual({ video_url: "v", audio_url: "a" });
		expect(lipsyncInput("fal-ai/kling-video/lipsync/audio-to-video", "v", "a")).toEqual({ video_url: "v", audio_url: "a" });
	});
	test("Qwen gets room for the whole text, up to fal's limit (the old cap of 4096 cut the longest texts)", () => {
		expect(qwenTokens(10)).toBe(400);
		expect(qwenTokens(1000)).toBe(1920);
		expect(qwenTokens(5000)).toBe(8192);
	});
	test("a clone speaks by its embedding, a ready voice by name; the style goes only with a ready voice", () => {
		expect(qwenSpeechInput({ text: "t", language: "Russian", voice: "Ryan", style: "calm" })).toEqual({ text: "t", language: "Russian", max_new_tokens: 400, voice: "Ryan", prompt: "calm" });
		expect(qwenSpeechInput({ text: "t", language: "Auto", voice: "url", cloned: true, reference: "r", style: "calm" })).toEqual({ text: "t", language: "Auto", max_new_tokens: 400, speaker_voice_embedding_file_url: "url", reference_text: "r" });
	});
	test("MiniMax: Speech 2.x reads `prompt`, Speech-02 `text`; a neutral emotion isn't sent", () => {
		const a = minimaxSpeechInput({ endpoint: "fal-ai/minimax/speech-2.8-turbo", text: "t", voice: "v", boost: "Russian", emotion: "neutral" });
		expect(a.prompt).toBe("t");
		expect((a.voice_setting as Record<string, unknown>).emotion).toBeUndefined();
		const b = minimaxSpeechInput({ endpoint: "fal-ai/minimax/speech-02-hd", text: "t", voice: "v", boost: "auto", emotion: "happy" });
		expect(b.text).toBe("t");
		expect((b.voice_setting as Record<string, unknown>).emotion).toBe("happy");
	});
});
