import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The server's side of the voice rule (fal/voice.ts): which model a job speaks on, which language it may ask for and which
// voice it gets — or the one sentence it is refused with, before anything is sent. A throwaway profile: no keys, no data.
const support = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-voicepick-"));
const saved = { STUDIO_SUPPORT_DIR: process.env.STUDIO_SUPPORT_DIR, STUDIO_DATA_DIR: process.env.STUDIO_DATA_DIR };
beforeAll(() => {
	process.env.STUDIO_SUPPORT_DIR = support;
	process.env.STUDIO_DATA_DIR = path.join(support, "data");
});
afterAll(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	fs.rmSync(support, { recursive: true, force: true });
});

const model = async (id: string) => {
	const { falModel } = await import("../models");
	return falModel(id) as NonNullable<ReturnType<typeof falModel>>;
};
const refusal = (run: () => unknown): string => {
	try {
		run();
	} catch (error) {
		return (error as Error).message;
	}
	return "";
};

describe("a voice job's model, language and voice", () => {
	test("a call may name a speech model of the list, and nothing else", async () => {
		const { speechModel } = await import("../voice");
		expect(speechModel("minimax/speech-2.8-hd").id).toBe("minimax/speech-2.8-hd");
		expect(speechModel("elevenlabs/eleven-v4-turbo").title).toBe("ElevenLabs v4 Turbo");
		expect(speechModel(undefined).task).toBe("tts");
		expect(speechModel("").task).toBe("tts");
		expect(refusal(() => speechModel("bytedance/latentsync"))).toContain("There is no voice model «bytedance/latentsync»");
		expect(refusal(() => speechModel("fal-ai/minimax/speech-02-hd"))).toContain("There is no voice model");
		expect(refusal(() => speechModel("minimax/voice-clone"))).toContain("There is no voice model");
	});

	test("a language the model's own list lacks is refused; ElevenLabs reads any language from the text", async () => {
		const { speechLanguage } = await import("../voice");
		const qwen = await model("wavespeed-ai/qwen3-tts/text-to-speech");
		const mm = await model("minimax/speech-2.6-turbo");
		const el = await model("elevenlabs/eleven-v4-turbo");
		expect(speechLanguage(qwen, "ru")).toBe("ru");
		expect(speechLanguage(qwen, "Russian")).toBe("ru");
		expect(speechLanguage(qwen, undefined)).toBeUndefined();
		expect(speechLanguage(qwen, "auto")).toBeUndefined();
		expect(refusal(() => speechLanguage(qwen, "tr"))).toBe("Qwen3 TTS has no Turkish language. Choose another language or another voice model.");
		expect(refusal(() => speechLanguage(qwen, "klingon"))).toContain("Qwen3 TTS has no klingon language");
		expect(speechLanguage(mm, "tr")).toBe("tr");
		expect(speechLanguage(mm, "vi")).toBe("vi");
		expect(speechLanguage(el, "tr")).toBe("tr");
		expect(speechLanguage(el, "ru")).toBe("ru");
	});

	test("the voice: the platform's own name for a ready voice; the first ready voice for what older builds saved", async () => {
		const { pickVoice } = await import("../voice");
		const qwen = await model("wavespeed-ai/qwen3-tts/text-to-speech");
		const mm = await model("minimax/speech-2.8-turbo");
		const el = await model("elevenlabs/multilingual-v2");
		expect(pickVoice("ryan", qwen)).toMatchObject({ id: "ryan", voice: "Ryan", name: "Ryan" });
		expect(pickVoice("mm:Calm_Woman", mm)).toMatchObject({ id: "mm:Calm_Woman", voice: "Calm_Woman" });
		expect(pickVoice("el:Roger", el)).toMatchObject({ id: "el:Roger", voice: "Roger" });
		expect(pickVoice(undefined, mm)).toMatchObject({ id: "mm:Determined_Man", voice: "Determined_Man" });
		expect(pickVoice("clone", el)).toMatchObject({ id: "el:Alicia", voice: "Alicia" });
		expect(pickVoice("svc:openai:alloy", qwen)).toMatchObject({ id: "ryan", voice: "Ryan" });
		// a look speaks through its own Qwen speaker
		expect(pickVoice("trend:x", qwen, { look: { speaker: "serena", name: "ASMR" } })).toMatchObject({ id: "trend:x", voice: "Serena", name: "ASMR" });
	});

	test("refused in words: another platform's voice, an unknown id, a voice that is gone or was never trained", async () => {
		const { pickVoice } = await import("../voice");
		const qwen = await model("wavespeed-ai/qwen3-tts/text-to-speech");
		const mm = await model("minimax/speech-2.6-turbo");
		const el = await model("elevenlabs/eleven-v4-turbo");
		expect(refusal(() => pickVoice("mm:Calm_Woman", qwen))).toBe("«Calm Woman» is a MiniMax voice. Switch the voice model to MiniMax, or choose a Qwen3 TTS voice.");
		expect(refusal(() => pickVoice("el:Roger", mm))).toContain("is a ElevenLabs voice");
		expect(refusal(() => pickVoice("ryan", el))).toContain("is a Qwen3 TTS voice");
		expect(refusal(() => pickVoice("nonsense", qwen))).toBe("Qwen3 TTS has no voice «nonsense». Choose a voice from its list.");
		expect(refusal(() => pickVoice("local:gone", qwen, { mine: null }))).toBe("This voice is no longer on this Mac. Choose another voice.");
		const mine = { path: "/tmp/x.wav", text: "words", name: "Иван", platform: "minimax" as const };
		expect(refusal(() => pickVoice("local:a", qwen, { mine }))).toContain("«Иван» is a MiniMax voice");
		expect(refusal(() => pickVoice("local:a", mm, { mine }))).toBe("«Иван» has no trained voice. Add the voice again.");
		expect(pickVoice("local:a", mm, { mine: { ...mine, voiceId: "GzAbc123456789" } })).toMatchObject({ id: "local:a", name: "Иван" });
		expect(refusal(() => pickVoice("trend:x", mm, { look: { speaker: "serena", name: "ASMR" } }))).toContain("Switch the voice model to Qwen3 TTS");
	});

	test("the voice's price is the speech alone, by the picked model's table (no clone sum, whatever is passed)", async () => {
		const { voicePrice } = await import("../voice");
		const { modelFor } = await import("../server");
		const { speechUsd } = await import("../../wavespeed/voice-platforms");
		const tts = modelFor("tts");
		expect(voicePrice(400)).toBeCloseTo(speechUsd(tts, 400), 8);
		expect(voicePrice(400, true)).toBe(voicePrice(400, false));
		expect(voicePrice(10)).toBeGreaterThanOrEqual(speechUsd(tts, 10));
	});
});
