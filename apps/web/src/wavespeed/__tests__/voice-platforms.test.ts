import { describe, expect, test } from "bun:test";
import { apiOf, byPrice, comparable, modelsFor } from "@/fal/models";
import { languagesOf, voicesOf } from "@/fal/model-voices";
import { WS_MODELS, wsCloneVoiceId, wsMinimaxCloneInput, wsSpeechRequest } from "../catalog";
import { clonePriceOf, firstVoiceOf, OWN_TTS, platformOf, platformOfVoice, speechUsd, VOICE_PLATFORMS, WS_QWEN_TTS } from "../voice-platforms";

// The table is held against WaveSpeed's own pages (wavespeed.ai/models/<id>/llms.txt, read 27.11.2026): ids, the voice
// field, the voices the schema names, the language enum, the price per 1,000 characters and the clone.
describe("the voice platforms", () => {
	const speech = WS_MODELS.filter((m) => m.task === "tts");

	test("every speech model belongs to exactly one platform; an unknown id to none (never a guess)", () => {
		expect(speech.length).toBe(13);
		for (const m of speech) expect(VOICE_PLATFORMS.filter((p) => p.models.includes(m.id)).length).toBe(1);
		// and the own card's Qwen3 TTS, a platform of its own (the third service, WISHES 120 / 122)
		expect(VOICE_PLATFORMS.flatMap((p) => p.models).sort()).toEqual([...speech.map((m) => m.id), OWN_TTS, "own/chatterbox-mtl"].sort());
		expect(platformOf("fal-ai/minimax/speech-02-hd")).toBeUndefined();
		expect(platformOf("elevenlabs/tts/turbo-v2.5")).toBeUndefined();
		expect(platformOf(undefined)).toBeUndefined();
		expect(platformOf("minimax/voice-clone")).toBeUndefined();
	});

	test("the three platforms the owner named, their models and their prices as the pages state them", () => {
		// the own card: Qwen3 TTS first (the default), Chatterbox, Fish Drama 3 last (premium, wish 164)
		expect(VOICE_PLATFORMS.map((p) => p.id)).toEqual(["qwen", "minimax", "eleven", "own", "own-chatterbox"]);
		const usd = Object.fromEntries(speech.map((m) => [m.id, m.usd]));
		expect(usd).toEqual({
			"wavespeed-ai/qwen3-tts/text-to-speech": 0.05,
			"minimax/speech-2.5-turbo-preview": 0.04,
			"minimax/speech-2.5-hd-preview": 0.06,
			"minimax/speech-2.6-turbo": 0.06,
			"minimax/speech-2.8-turbo": 0.06,
			"minimax/speech-2.6-hd": 0.1,
			"minimax/speech-2.8-hd": 0.1,
			"elevenlabs/eleven-v4-turbo": 0.04,
			"elevenlabs/eleven-v4": 0.08,
			"elevenlabs/flash-v2.5": 0.1,
			"elevenlabs/turbo-v2.5": 0.1,
			"elevenlabs/multilingual-v2": 0.2,
			"elevenlabs/eleven-v3": 0.2,
		});
		expect(speech.every((m) => apiOf(m) === "wavespeed" && m.unit === "1k-chars")).toBe(true);
	});

	test("the model list is cheapest first, and kie.ai has no speech model in it", () => {
		const list = byPrice(modelsFor("tts"), (m) => comparable(m));
		expect(modelsFor("tts").map((m) => m.id)).toEqual(list.map((m) => m.id));
		for (let i = 1; i < list.length; i++) expect(list[i].usd).toBeGreaterThanOrEqual(list[i - 1].usd);
		expect(modelsFor("tts").some((m) => m.api === "kie")).toBe(false);
		expect(modelsFor("tts").length).toBe(13);
	});

	test("each platform lists exactly the voices its schema names; no voice is in two platforms", () => {
		const [qwen, minimax, eleven] = VOICE_PLATFORMS;
		expect(qwen.voices.map((v) => v.voice).sort()).toEqual(["Aiden", "Dylan", "Eric", "Ono_Anna", "Ryan", "Serena", "Sohee", "Uncle_Fu", "Vivian"]);
		expect(minimax.voices.map((v) => v.voice).sort()).toEqual(
			["Abbess", "Calm_Woman", "Casual_Guy", "Decent_Boy", "Deep_Voice_Man", "Determined_Man", "Elegant_Man", "Exuberant_Girl", "Friendly_Person", "Imposing_Manner", "Inspirational_girl", "Lively_Girl", "Lovely_Girl", "Patient_Man", "Sweet_Girl_2", "Wise_Woman", "Young_Knight"],
		);
		expect(eleven.voices.length).toBe(41);
		expect(eleven.voices[0].voice).toBe("Alicia");
		expect(eleven.voices.some((v) => v.voice === "Roger") && eleven.voices.some((v) => v.voice === "Eddie")).toBe(true);
		// the own card's voice library (wish 161) is the one list shared by its platforms (it speaks through samples)
		const ids = VOICE_PLATFORMS.flatMap((p) => p.voices.map((v) => v.id)).filter((id) => !id.startsWith("own:lib:"));
		expect(new Set(ids).size).toBe(ids.length);
		expect(minimax.voices.every((v) => v.id === `mm:${v.voice}`)).toBe(true);
		expect(eleven.voices.every((v) => v.id === `el:${v.voice}`)).toBe(true);
		// «Eric» is a Qwen voice and an ElevenLabs voice: two ids, two platforms
		expect(platformOfVoice("eric")?.id).toBe("qwen");
		expect(platformOfVoice("el:Eric")?.id).toBe("eleven");
		expect(platformOfVoice("mm:Calm_Woman")?.id).toBe("minimax");
		expect(platformOfVoice("svc:elevenlabs:x")).toBeUndefined();
	});

	test("the models of one platform share one voice list; a new draft starts on the model's first ready voice", () => {
		const ids = (model: string) => voicesOf(model).map((v) => v.id);
		expect(ids("minimax/speech-2.6-turbo")).toEqual(ids("minimax/speech-2.8-hd"));
		expect(ids("elevenlabs/eleven-v4-turbo")).toEqual(ids("elevenlabs/multilingual-v2"));
		expect(ids("minimax/speech-2.6-turbo").some((id) => ids("elevenlabs/eleven-v4").includes(id) || ids(WS_QWEN_TTS).includes(id))).toBe(false);
		expect(firstVoiceOf(WS_QWEN_TTS)).toBe("ryan");
		expect(firstVoiceOf("minimax/speech-2.8-turbo")).toBe("mm:Determined_Man");
		expect(firstVoiceOf("elevenlabs/eleven-v3")).toBe("el:Alicia");
		expect(voicesOf("kie/some-tts")).toEqual([]);
	});

	test("languages: Qwen's ten, MiniMax's forty, none for ElevenLabs (it has no language field)", () => {
		expect(languagesOf(WS_QWEN_TTS).map((l) => l.code).sort()).toEqual(["de", "en", "es", "fr", "it", "ja", "ko", "pt", "ru", "zh"]);
		expect(languagesOf("minimax/speech-2.8-hd").length).toBe(40);
		expect(languagesOf("minimax/speech-2.6-turbo").map((l) => l.code)).toContain("tr");
		expect(languagesOf("elevenlabs/eleven-v4-turbo")).toEqual([]);
	});

	test("adding a voice: free on Qwen, $1.60 on MiniMax, none on ElevenLabs", () => {
		expect(clonePriceOf(WS_QWEN_TTS)).toBe(0);
		expect(clonePriceOf("minimax/speech-2.5-turbo-preview")).toBe(1.6);
		expect(clonePriceOf("minimax/speech-2.8-hd")).toBe(1.6);
		expect(clonePriceOf("elevenlabs/eleven-v4-turbo")).toBeNull();
		expect(platformOf(WS_QWEN_TTS)?.clone).toEqual({ kind: "sample", endpoint: "wavespeed-ai/qwen3-tts/voice-clone", usd: 0 });
		expect(platformOf("minimax/speech-2.6-hd")?.clone).toEqual({ kind: "trained", endpoint: "minimax/voice-clone", usd: 1.6 });
	});
});

describe("the request each platform's speech model gets", () => {
	test("Qwen3 TTS: text, language, voice (its own parameter and name)", () => {
		const r = wsSpeechRequest({ id: WS_QWEN_TTS }, { text: " Привет. ", voice: "Ryan", iso: "ru" });
		expect(r.endpoint).toBe(WS_QWEN_TTS);
		expect(r.input).toEqual({ text: "Привет.", language: "Russian", voice: "Ryan" });
		expect(wsSpeechRequest({ id: WS_QWEN_TTS }, { text: "Hi", voice: "Vivian", style: "whisper" }).input).toEqual({ text: "Hi", language: "auto", voice: "Vivian", style_instruction: "whisper" });
		// a language its enum lacks is never sent as a word of another model
		expect(wsSpeechRequest({ id: WS_QWEN_TTS }, { text: "Merhaba", voice: "Ryan", iso: "tr" }).input.language).toBe("auto");
	});

	test("Qwen3 TTS, an added voice: the clone endpoint reads the sample (audio, text, language, reference_text)", () => {
		const r = wsSpeechRequest({ id: WS_QWEN_TTS }, { text: "Привет", voice: "https://files/sample.wav", cloned: true, referenceText: " что сказано в образце ", iso: "ru", style: "calm" });
		expect(r.endpoint).toBe("wavespeed-ai/qwen3-tts/voice-clone");
		expect(r.input).toEqual({ audio: "https://files/sample.wav", text: "Привет", language: "Russian", reference_text: "что сказано в образце" });
	});

	test("MiniMax: text, voice_id, language_boost, format (speed and emotion only when set)", () => {
		for (const id of ["minimax/speech-2.6-turbo", "minimax/speech-2.8-hd", "minimax/speech-2.5-turbo-preview"]) {
			const r = wsSpeechRequest({ id }, { text: "Привет", voice: "Calm_Woman", iso: "ru" });
			expect(r.endpoint).toBe(id);
			expect(r.input).toEqual({ text: "Привет", voice_id: "Calm_Woman", language_boost: "Russian", format: "mp3" });
		}
		expect(wsSpeechRequest({ id: "minimax/speech-2.6-turbo" }, { text: "Hi", voice: "GzTrained123456789", cloned: true, speed: 1.25, style: "energetic" }).input).toEqual({ text: "Hi", voice_id: "GzTrained123456789", speed: 1.25, emotion: "happy", format: "mp3" });
		expect(wsSpeechRequest({ id: "minimax/speech-2.6-turbo" }, { text: "你好", voice: "Wise_Woman", iso: "yue" }).input.language_boost).toBe("Chinese,Yue");
	});

	test("ElevenLabs: text and voice_id, nothing else (no language, no speed, no style)", () => {
		for (const id of ["elevenlabs/eleven-v4-turbo", "elevenlabs/multilingual-v2", "elevenlabs/eleven-v3"]) {
			const r = wsSpeechRequest({ id }, { text: "Привет", voice: "Roger", iso: "ru", speed: 1.3, style: "calm" });
			expect(r.endpoint).toBe(id);
			expect(r.input).toEqual({ text: "Привет", voice_id: "Roger" });
		}
	});

	test("a model of no platform has no request", () => {
		expect(() => wsSpeechRequest({ id: "fal-ai/minimax/speech-02-hd" }, { text: "x", voice: "y" })).toThrow();
	});

	test("a trained voice's id follows WaveSpeed's rule (a letter first, letters and digits, 8 or more), whatever the seed", () => {
		for (const seed of ["abcdefabcdefabcdef", "", "0123456789", "ффф---", "deadbeefcafe"]) {
			const id = wsCloneVoiceId(seed);
			expect(id).toMatch(/^[A-Za-z][A-Za-z0-9]{7,}$/);
			expect(id).toMatch(/\d/);
			expect(id).toMatch(/[A-Za-z]/);
		}
	});

	test("the clone request previews on the picked MiniMax model's own short name", () => {
		expect(wsMinimaxCloneInput("https://f/s.m4a", "Gz1", "minimax/speech-2.8-hd")).toMatchObject({ audio: "https://f/s.m4a", custom_voice_id: "Gz1", model: "speech-2.8-hd" });
		expect(wsMinimaxCloneInput("u", "v", "minimax/speech-2.5-turbo-preview").model).toBe("speech-2.5-turbo-preview");
		expect(wsMinimaxCloneInput("u", "v").model).toBe("speech-2.6-turbo");
		expect(wsMinimaxCloneInput("u", "v", WS_QWEN_TTS).model).toBe("speech-2.6-turbo");
	});
});

describe("the price of a line", () => {
	const model = (id: string) => WS_MODELS.find((m) => m.id === id) as (typeof WS_MODELS)[number];
	test("Qwen3 TTS never costs under its minimum charge: a 20-character line is $0.005, 1,000 characters $0.05", () => {
		expect(speechUsd(model(WS_QWEN_TTS), 20)).toBeCloseTo(0.005, 6);
		expect(speechUsd(model(WS_QWEN_TTS), 100)).toBeCloseTo(0.005, 6);
		expect(speechUsd(model(WS_QWEN_TTS), 1000)).toBeCloseTo(0.05, 6);
		expect(speechUsd(model(WS_QWEN_TTS), 3000)).toBeCloseTo(0.15, 6);
	});
	test("MiniMax and ElevenLabs are proportional (no minimum on their pages)", () => {
		expect(speechUsd(model("minimax/speech-2.6-turbo"), 100)).toBeCloseTo(0.006, 6);
		expect(speechUsd(model("minimax/speech-2.8-hd"), 1000)).toBeCloseTo(0.1, 6);
		expect(speechUsd(model("elevenlabs/eleven-v4-turbo"), 100)).toBeCloseTo(0.004, 6);
		expect(speechUsd(model("elevenlabs/multilingual-v2"), 500)).toBeCloseTo(0.1, 6);
	});
});
