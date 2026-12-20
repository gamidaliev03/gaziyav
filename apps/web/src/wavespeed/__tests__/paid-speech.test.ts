import { expect, test } from "bun:test";
import { chosenModel, falModel, modelsFor, price } from "@/fal/models";
import { MODAL_TTS } from "@/modal/models";
import { wsLipsyncInput, wsSpeechRequest } from "../catalog";
import { PAID_QWEN_CLONE, PAID_QWEN_DESIGN, PAID_QWEN_TTS, PAID_SYNC_2, PAID_SYNC_3, paidSyncSeconds } from "../paid-speech";
import { speechUsd } from "../voice-platforms";

const wave = { backend: "wavespeed", kie: false } as const;

test("speech choices stick to the selected backend and explicit accepted IDs still resolve", () => {
	expect(chosenModel("tts", { tts: MODAL_TTS }, wave).id).toBe(PAID_QWEN_TTS);
	expect(chosenModel("tts", { tts: PAID_QWEN_TTS }).id).toBe(PAID_QWEN_TTS);
	expect(chosenModel("tts", { tts: MODAL_TTS }).id).toBe(PAID_QWEN_TTS);
	expect(chosenModel("clone", {}, wave).id).toBe(PAID_QWEN_CLONE);
	expect(modelsFor("lipsync", wave).map((model) => model.id)).toEqual([PAID_SYNC_2, PAID_SYNC_3]);
	expect(falModel(PAID_SYNC_3)?.api).toBe("wavespeed");
});

test("WaveSpeed receives the documented preset, sample, and design wire shapes", () => {
	const model = falModel(PAID_QWEN_TTS)!;
	expect(wsSpeechRequest(model, { text: " Привет ", voice: "Ryan", iso: "ru", style: "calm" })).toMatchObject({
		endpoint: PAID_QWEN_TTS,
		input: { text: "Привет", language: "Russian", voice: "Ryan", style_instruction: "calm" },
	});
	expect(wsSpeechRequest(model, { text: "Hi", voice: "https://cdn.test/voice.wav", cloned: true }).input).toEqual({
		text: "Hi", language: "auto", audio: "https://cdn.test/voice.wav",
	});
	expect(wsSpeechRequest(model, { text: "Hi", voice: "vd-english-male-adult-warm-calm" })).toMatchObject({
		endpoint: PAID_QWEN_DESIGN,
		input: { text: "Hi", voice_description: expect.any(String) },
	});
	expect(speechUsd(model, 2)).toBe(0.005);
	expect(speechUsd(model, 200)).toBeCloseTo(0.01);
});

test("Sync 2 and Sync 3 use their own wire controls and round billable seconds up", () => {
	expect(wsLipsyncInput(PAID_SYNC_2, "video", "audio", { syncMode: "loop" })).toEqual({ video: "video", audio: "audio", sync_mode: "loop" });
	expect(wsLipsyncInput(PAID_SYNC_3, "video", "audio", { syncMode: "cut_off" })).toEqual({ video: "video", audio: "audio" });
	expect(price(falModel(PAID_SYNC_2)!, paidSyncSeconds(PAID_SYNC_2, 4.2, 8, "cut_off"))).toBeCloseTo(0.25);
	expect(price(falModel(PAID_SYNC_3)!, paidSyncSeconds(PAID_SYNC_3, 4.2, 8.1))).toBeCloseTo(1.215);
});
