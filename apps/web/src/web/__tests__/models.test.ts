import { describe, expect, test } from "bun:test";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_CLONE, PAID_QWEN_TTS } from "@/wavespeed/paid-speech";
import { migrateModelId } from "../models";
import { readChoices, CHOICES_SLOT } from "../account/adapter";

describe("saved browser model migration (WaveSpeed)", () => {
	test("maps legacy saved ids to WaveSpeed defaults and rejects unknown ids", () => {
		expect(migrateModelId("fal-ai/latentsync", "lipsync")).toBe(FAL_DEFAULTS.lipsync);
		expect(migrateModelId("modal/tbdub-teacher", "lipsync")).toBe(FAL_DEFAULTS.lipsync);
		expect(migrateModelId("own/qwen3-tts-clone", "clone")).toBe(PAID_QWEN_CLONE);
		expect(migrateModelId("modal/qwen3-tts", "tts")).toBe(PAID_QWEN_TTS);
		expect(migrateModelId("own/minimax-h3-t2v-quick", "video")).toBe(FAL_DEFAULTS.video);
		expect(migrateModelId("fal-ai/sync-lipsync/v2", "lipsync")).toBeNull();
		expect(migrateModelId("modal/h3-image-quick", "video")).toBeNull();
	});

	test("saved picks are canonicalized to WaveSpeed and unsupported picks are removed", () => {
		const values = new Map<string, string>([
			[CHOICES_SLOT, JSON.stringify({ lipsync: "fal-ai/latentsync", tts: "fal-ai/qwen-3-tts/text-to-speech/1.7b", image: "fal-ai/flux/schnell" })],
		]);
		const kv = {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => void values.set(key, value),
			removeItem: (key: string) => void values.delete(key),
		};
		expect(readChoices(kv)).toEqual({ lipsync: FAL_DEFAULTS.lipsync, tts: PAID_QWEN_TTS });
		expect(JSON.parse(values.get(CHOICES_SLOT)!)).toEqual({ lipsync: FAL_DEFAULTS.lipsync, tts: PAID_QWEN_TTS });
	});
});
