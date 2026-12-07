import { describe, expect, test } from "bun:test";
import { FAL_DEFAULTS } from "@/fal/models";
import { migrateModelId } from "../models";
import { readChoices, CHOICES_SLOT } from "../account/adapter";

describe("saved browser model migration", () => {
	test("maps only known equivalents and rejects unknown hosted ids", () => {
		// The retired saved id migrates to the app's own default lipsync model (TBDub Teacher), not to the cheapest catalog
		// row (modelsFor() is sorted by price and that row became TBDub Student).
		expect(migrateModelId("fal-ai/latentsync", "lipsync")).toBe(FAL_DEFAULTS.lipsync);
		expect(migrateModelId("own/qwen3-tts-clone", "clone")).toBe("modal/qwen3-tts-clone");
		expect(migrateModelId("own/minimax-h3-t2v-quick", "video")).toBe("modal/h3-video-quick/text");
		expect(migrateModelId("fal-ai/sync-lipsync/v2", "lipsync")).toBeNull();
		expect(migrateModelId("modal/h3-image-quick", "video")).toBeNull();
	});

	test("saved picks are canonicalized and unsupported picks are removed", () => {
		const values = new Map<string, string>([[CHOICES_SLOT, JSON.stringify({ lipsync: "fal-ai/latentsync", tts: "fal-ai/qwen-3-tts/text-to-speech/1.7b", image: "fal-ai/flux/schnell" })]]);
		const kv = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
		expect(readChoices(kv)).toEqual({ lipsync: FAL_DEFAULTS.lipsync, tts: "modal/qwen3-tts" });
		expect(JSON.parse(values.get(CHOICES_SLOT)!)).toEqual({ lipsync: FAL_DEFAULTS.lipsync, tts: "modal/qwen3-tts" });
	});
});
