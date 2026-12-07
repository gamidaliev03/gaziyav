import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODAL_TTS } from "@/modal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";
import { OWN_TTS } from "@/wavespeed/voice-platforms";

// Server-side voice selection under the Modal catalog. A throwaway profile keeps model picks and saved voices isolated.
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

describe("a Modal voice job's model, language and voice", () => {
	test("known Modal and WaveSpeed Qwen model ids are accepted", async () => {
		const { speechModel } = await import("../voice");
		expect(speechModel(MODAL_TTS).id).toBe(MODAL_TTS);
		expect(speechModel(OWN_TTS)).toMatchObject({ id: OWN_TTS, api: "modal", task: "tts" });
		expect(speechModel(undefined).task).toBe("tts");
		expect(speechModel("").task).toBe("tts");
		expect(speechModel(PAID_QWEN_TTS)).toMatchObject({ id: PAID_QWEN_TTS, api: "wavespeed", task: "tts" });
		for (const id of ["modal/chatterbox-mtl", "minimax/speech-2.8-hd", "elevenlabs/eleven-v4-turbo", "modal/latentsync-1.6"])
			expect(refusal(() => speechModel(id))).toContain("There is no voice model");
	});

	test("Qwen's own ten languages are enforced", async () => {
		const { speechLanguage } = await import("../voice");
		const qwen = await model(MODAL_TTS);
		expect(speechLanguage(qwen, "ru")).toBe("ru");
		expect(speechLanguage(qwen, "Russian")).toBe("ru");
		expect(speechLanguage(qwen, undefined)).toBeUndefined();
		expect(speechLanguage(qwen, "auto")).toBeUndefined();
		expect(refusal(() => speechLanguage(qwen, "tr"))).toBe("Qwen3 TTS has no Turkish language. Choose another language or another voice model.");
		expect(refusal(() => speechLanguage(qwen, "klingon"))).toContain("Qwen3 TTS has no klingon language");
	});

	test("established own: voices survive and unprefixed legacy Qwen ids migrate to them", async () => {
		const { pickVoice } = await import("../voice");
		const qwen = await model(MODAL_TTS);
		expect(pickVoice("own:ryan", qwen)).toMatchObject({ id: "own:ryan", voice: "Ryan", name: "Ryan" });
		expect(pickVoice("ryan", qwen)).toMatchObject({ id: "own:ryan", voice: "Ryan", name: "Ryan" });
		for (const old of [undefined, "clone", "svc:openai:alloy", "fal-el:Rachel"])
			expect(pickVoice(old, qwen)).toMatchObject({ id: "own:ryan", voice: "Ryan" });
		expect(pickVoice("trend:x", qwen, { look: { speaker: "serena", name: "ASMR" } })).toMatchObject({ id: "trend:x", voice: "Serena", name: "ASMR" });
		expect(pickVoice("trend:x", qwen, { look: { speaker: "own:serena", name: "ASMR" } })).toMatchObject({ voice: "Serena" });
	});

	test("Qwen samples saved as qwen or own remain valid; retired platforms and unknown voices do not", async () => {
		const { pickVoice } = await import("../voice");
		const qwen = await model(MODAL_TTS);
		for (const platform of ["qwen", "own"] as const) {
			const mine = { path: "/tmp/x.wav", text: "words", name: "Иван", platform };
			expect(pickVoice("local:a", qwen, { mine })).toMatchObject({ id: "local:a", name: "Иван", mine });
		}
		const retired = { path: "/tmp/x.wav", text: "words", name: "Диктор", platform: "minimax" as const };
		expect(refusal(() => pickVoice("local:m", qwen, { mine: retired }))).toContain("is a minimax voice");
		expect(refusal(() => pickVoice("local:gone", qwen, { mine: null }))).toBe("This voice is no longer on this Mac. Choose another voice.");
		expect(refusal(() => pickVoice("mm:Calm_Woman", qwen))).toContain("Qwen3 TTS has no voice");
		expect(refusal(() => pickVoice("el:Roger", qwen))).toContain("Qwen3 TTS has no voice");
	});

	test("standalone paid voice training stays unavailable", async () => {
		const { trainVoice } = await import("../voice");
		const { platformOf } = await import("@/wavespeed/voice-platforms");
		const qwen = await model(MODAL_TTS);
		await expect(trainVoice("sample.wav", "/tmp", platformOf(qwen.id)!)).rejects.toThrow("standalone voice training is not available");
	});

	test("the pre-run price remains a speech estimate with no clone fee", async () => {
		const { voicePrice } = await import("../voice");
		const { modelFor } = await import("../server");
		const { speechUsd } = await import("@/wavespeed/voice-platforms");
		const tts = modelFor("tts");
		expect(voicePrice(400)).toBeCloseTo(speechUsd(tts, 400), 8);
		expect(voicePrice(400, true)).toBe(voicePrice(400, false));
	});
});
