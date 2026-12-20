import { describe, expect, test } from "bun:test";
import { modelsFor, price, priceLine } from "@/fal/models";
import { languagesOf, voicesOf } from "@/fal/model-voices";
import { MODAL_CLONE, MODAL_TTS, modalRawModel } from "@/modal/models";
import { WS_MODELS, wsSpeechRequest } from "../catalog";
import { PAID_QWEN_TTS } from "../paid-speech";
import { clonePriceOf, firstVoiceOf, isPlatformId, OWN_TTS, platformById, platformOf, platformOfVoice, sharesVoices, speechUsd, VOICE_PLATFORMS, WS_QWEN_TTS, WS_SPEECH_MODELS } from "../voice-platforms";

describe("the single Modal voice platform", () => {
	test("only Qwen is offered for speech; Chatterbox with mandatory reference audio is not a preset", () => {
		expect(WS_SPEECH_MODELS.map((m) => m.id)).toEqual([MODAL_TTS]);
		expect(WS_MODELS.filter((m) => m.task === "tts").map((m) => m.id)).toEqual([MODAL_TTS]);
		expect(modelsFor("tts", { backend: "modal", kie: false }).filter((m) => platformOf(m.id)).map((m) => m.id)).toEqual([MODAL_TTS]);
		expect(modelsFor("tts").filter((m) => platformOf(m.id)).map((m) => m.id)).toEqual([PAID_QWEN_TTS]);
		expect(VOICE_PLATFORMS.map((p) => p.id)).toEqual(["own", "wavespeed-qwen"]);
		expect(modelsFor("tts", { backend: "wavespeed", kie: false }).map((m) => m.id)).toEqual([PAID_QWEN_TTS]);
		expect(platformOf("modal/chatterbox-mtl")).toBeUndefined();
		expect(platformOf("minimax/speech-2.8-hd")).toBeUndefined();
		expect(platformOf("elevenlabs/eleven-v4-turbo")).toBeUndefined();
	});

	test("the nine established own: ids survive, in order, with the real Qwen speaker names", () => {
		const own = platformOf(WS_QWEN_TTS);
		expect(own?.voices.map((v) => v.id)).toEqual(["own:ryan", "own:aiden", "own:eric", "own:dylan", "own:uncle_fu", "own:vivian", "own:serena", "own:ono_anna", "own:sohee"]);
		expect(own?.voices.map((v) => v.voice).sort()).toEqual(["Aiden", "Dylan", "Eric", "Ono_Anna", "Ryan", "Serena", "Sohee", "Uncle_Fu", "Vivian"]);
		expect(own?.voices.some((v) => v.id.startsWith("own:lib:"))).toBe(false);
		expect(platformOfVoice("own:ryan")?.id).toBe("own");
		expect(firstVoiceOf(WS_QWEN_TTS)).toBe("own:ryan");
		expect(voicesOf(OWN_TTS)).toEqual(voicesOf(WS_QWEN_TTS));
	});

	test("languages, sample voices and old saved platform ids follow the same Modal Qwen model", () => {
		expect(languagesOf(WS_QWEN_TTS).map((l) => l.code).sort()).toEqual(["de", "en", "es", "fr", "it", "ja", "ko", "pt", "ru", "zh"]);
		expect(clonePriceOf(WS_QWEN_TTS)).toBe(0);
		expect(platformOf(WS_QWEN_TTS)?.clone).toEqual({ kind: "sample", endpoint: MODAL_CLONE, usd: 0 });
		expect(sharesVoices("qwen", "own")).toBe(true);
		expect(sharesVoices("own", "qwen")).toBe(true);
		expect(sharesVoices("own", "minimax")).toBe(false);
		expect(platformById("qwen")).toBe(VOICE_PLATFORMS[0]);
		expect(isPlatformId("minimax")).toBe(true);
		expect(isPlatformId("not-a-platform")).toBe(false);
	});

	test("Qwen accepts the full 30-second reference prepared by Add voice", () => {
		expect(modalRawModel("qwen3-tts")?.max_input_seconds).toEqual({ audio: 30 });
	});
});

describe("the Modal speech request", () => {
	test("a preset sends text, voice_id and Qwen's language/style fields", () => {
		const r = wsSpeechRequest({ id: WS_QWEN_TTS }, { text: " Привет. ", voice: "Ryan", iso: "ru", style: "calm" });
		expect(r.endpoint).toBe(MODAL_TTS);
		expect(r.input).toEqual({ text: "Привет.", voice_id: "Ryan", language: "Russian", style_instruction: "calm" });
		expect(wsSpeechRequest({ id: WS_QWEN_TTS }, { text: "Hi", voice: "Vivian" }).input).toEqual({ text: "Hi", voice_id: "Vivian" });
	});

	test("a synthetic VoiceDesign preset keeps its id and selects the full design mode", () => {
		const id = "vd-english-male-adult-deep-confident";
		const r = wsSpeechRequest({ id: WS_QWEN_TTS }, { text: "Welcome", voice: id, style: "A deep and resonant adult male voice, confident, articulate delivery. Speak natural English with clear pronunciation." });
		expect(r.endpoint).toBe(MODAL_TTS);
		expect(r.input).toMatchObject({ text: "Welcome", voice_id: id, tts_mode: "design", style_instruction: expect.stringContaining("Speak natural English") });
	});

	test("a sample voice sends its uploaded handle directly as audio, with no training request", () => {
		const r = wsSpeechRequest({ id: WS_QWEN_TTS }, { text: "Привет", voice: "modal-file:voices/sample.wav", cloned: true, referenceText: " образец ", iso: "ru" });
		expect(r.endpoint).toBe(MODAL_CLONE);
		expect(r.input).toEqual({ audio: "modal-file:voices/sample.wav", text: "Привет", language: "Russian", reference_text: "образец" });
	});

	test("a model outside the Qwen platform has no request", () => {
		expect(() => wsSpeechRequest({ id: "modal/chatterbox-mtl" }, { text: "x", voice: "Ryan" })).toThrow();
		expect(() => wsSpeechRequest({ id: "minimax/speech-2.8-hd" }, { text: "x", voice: "Calm_Woman" })).toThrow();
	});
});

describe("the speech estimate", () => {
	test("a short Modal job has a fixed GPU load cost and longer speech adds inference time", () => {
		const model = WS_SPEECH_MODELS[0];
		const short = speechUsd(model, 86);
		expect(short).toBeCloseTo(0.010925, 6);
		expect(price(model, 86)).toBe(short);
		expect(speechUsd({ ...model, id: OWN_TTS }, 86)).toBe(short);
		expect(speechUsd(model, 20)).toBe(speechUsd(model, 80));
		expect(speechUsd(model, 800)).toBeGreaterThan(short * 4);
		expect(speechUsd(model, 800)).toBeLessThan(short * 10);
		expect(priceLine(model)).toContain("per short line");
	});
});
