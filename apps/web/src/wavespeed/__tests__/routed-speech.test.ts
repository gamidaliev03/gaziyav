import { expect, test } from "bun:test";
import { modelsFor } from "@/fal/models";
import { pickVoice, speechModel } from "@/fal/voice";
import { MODAL_TTS } from "@/modal/models";
import { wsSpeechRequest } from "../catalog";
import { PAID_QWEN_CLONE, PAID_QWEN_TTS } from "../paid-speech";
import { platformOf, readyVoicesOf } from "../voice-platforms";
import { voiceForModel } from "../voice-rules";

test("WaveSpeed offers Qwen TTS, Qwen sample-based cloning, and nine canonical Qwen speakers", () => {
	const keys = { backend: "wavespeed" as const, kie: false };
	expect(modelsFor("tts", keys).map((model) => model.id)).toEqual([PAID_QWEN_TTS]);
	expect(modelsFor("clone", keys).map((model) => model.id)).toEqual([PAID_QWEN_CLONE]);
	expect(readyVoicesOf(PAID_QWEN_TTS).map((voice) => voice.voice).sort()).toEqual([
		"Aiden", "Dylan", "Eric", "Ono_Anna", "Ryan", "Serena", "Sohee", "Uncle_Fu", "Vivian",
	]);
	for (const id of ["minimax/speech-2.8-hd", "elevenlabs/eleven-v4-turbo"]) {
		expect(readyVoicesOf(id)).toEqual([]);
		expect(() => speechModel(id)).toThrow(/There is no voice model/);
	}
});

test("a Qwen speaker reaches the exact model and unrelated vendor voices are refused before quoting", () => {
	const input = { text: "Привет.", voice: "Eric", iso: "ru", style: "happy", speed: 1.2 };
	expect(wsSpeechRequest({ id: PAID_QWEN_TTS }, input)).toMatchObject({ endpoint: PAID_QWEN_TTS, input: { text: "Привет.", language: "Russian", voice: "Eric", style_instruction: "happy" } });
	for (const voice of ["el:Eric", "Alicia", "mm:Wise_Woman", "unknown-voice"]) {
		expect(() => wsSpeechRequest({ id: PAID_QWEN_TTS }, { ...input, voice })).toThrow(/no voice/);
	}
	expect(() => wsSpeechRequest({ id: PAID_QWEN_TTS }, { ...input, voice: "modal-file:voices/sample.wav", cloned: true })).toThrow(/WaveSpeed audio upload/);
});

test("saved Qwen speaker names retain their voice and sample clones stay with their provider", () => {
	const model = speechModel(PAID_QWEN_TTS);
	const saved = { path: "/tmp/fixture.wav", text: "Fixture", name: "My narrator", platform: "wavespeed-qwen" as const };
	expect(pickVoice("local:narrator", model, { mine: saved })).toMatchObject({ id: "local:narrator", mine: saved });
	expect(voiceForModel("local:narrator", model.id, [{ id: "local:narrator", platform: "wavespeed-qwen" }])).toBe("local:narrator");
	expect(() => pickVoice("local:narrator", speechModel(MODAL_TTS), { mine: saved })).toThrow(/WaveSpeed/);
	expect(() => pickVoice("local:modal", model, { mine: { ...saved, platform: "own" } })).toThrow(/Qwen3 TTS/);
	for (const voice of ["el:Eric", "Alicia", "svc:elevenlabs:Rachel", "fal-el:Rachel"]) expect(() => pickVoice(voice, model)).toThrow(/has no voice/);
	for (const old of ["Eric", "eric", "own:eric"]) {
		expect(pickVoice(old, model)).toMatchObject({ id: "own:eric", voice: "Eric" });
		expect(voiceForModel(old, model.id)).toBe("own:eric");
	}
	expect(platformOf(MODAL_TTS)?.id).toBe("own");
});
