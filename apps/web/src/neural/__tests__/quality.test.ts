import { describe, expect, test } from "bun:test";
import { describe as describeStep, effectFor, FAMILIES, LEGACY_QUALITY_SECTIONS, neuralEffect, QUALITY_GROUP, qualityFactor, qualityRequest, qualityValuesOf } from "../catalog";
import { enlargement, frameFactor, scaledSize, sizeFor, slowClips, stretchedClips } from "../stretch";

// Picture quality (WISHES 98): one tool — Clean-up × Detail × Size — one helper call, one new file.
describe("qualityRequest", () => {
	test("nothing to do: no clean-up, no detail, same size", () => {
		expect(qualityRequest({ clean: "off", detail: "off", size: "same" })).toBeNull();
		expect(qualityRequest({ clean: "off", detail: "off", size: "frame", factor: 1 })).toBeNull();
	});
	test("same size: the enhance pass (denoise only, or noise + detail)", () => {
		expect(qualityRequest({ clean: "light", detail: "off", size: "same" })).toEqual({ op: "enhance", params: { preset: "denoise", level: 0.02, sharpness: 0.4 } });
		expect(qualityRequest({ clean: "strong", detail: "off", size: "same" })).toEqual({ op: "enhance", params: { preset: "denoise", level: 0.05, sharpness: 0.4 } });
		expect(qualityRequest({ clean: "light", detail: "on", size: "same" })).toEqual({ op: "enhance", params: { preset: "enhance", level: 0.02, sharpness: 0.4, strength: 1 } });
		expect(qualityRequest({ clean: "off", detail: "on", size: "same" })).toEqual({ op: "enhance", params: { preset: "enhance", level: 0, sharpness: 0, strength: 1 } });
	});
	test("bigger: ONE upscale pass with the clean-up inside it; plain scale without it", () => {
		expect(qualityRequest({ clean: "off", detail: "off", size: "2" })).toEqual({ op: "upscale", params: { scale: 2 } });
		expect(qualityRequest({ clean: "off", detail: "off", size: "4" })).toEqual({ op: "upscale", params: { scale: 4 } });
		expect(qualityRequest({ clean: "light", detail: "on", size: "2" })).toEqual({ op: "upscale", params: { scale: 2, preset: "enhance", level: 0.02, sharpness: 0.4, strength: 1 } });
		expect(qualityRequest({ clean: "strong", detail: "off", size: "4" })).toEqual({ op: "upscale", params: { scale: 4, preset: "denoise", level: 0.05, sharpness: 0.4 } });
		expect(qualityRequest({ clean: "off", detail: "off", size: "frame", factor: 1.777 })).toEqual({ op: "upscale", params: { scale: 1.78 } });
	});
	test("factor: 2, 4, the frame's (clamped to 4), else 1", () => {
		expect(qualityFactor({ size: "same" })).toBe(1);
		expect(qualityFactor({ size: "2" })).toBe(2);
		expect(qualityFactor({ size: "frame", factor: 9 })).toBe(4);
		expect(qualityFactor({ size: "frame", factor: 1.001 })).toBe(1);
	});
	test("names: «Picture quality», «Picture quality 2×», «Picture quality 1.5×»; done line and effect id", () => {
		const f = FAMILIES.quality;
		expect(describeStep(f, { size: "same" })).toBe("Picture quality");
		expect(describeStep(f, { size: "2" })).toBe("Picture quality 2×");
		expect(describeStep(f, { size: "4" })).toBe("Picture quality 4×");
		expect(describeStep(f, { size: "frame", factor: 1.5 })).toBe("Picture quality 1.5×");
		const e = effectFor("quality", { size: "2" });
		expect(e.id).toBe("ai.quality");
		expect(e.done).toBe("Quality improved");
	});
});

describe("old results stay valid", () => {
	test("the old effect ids still resolve to their families, all in the quality group", () => {
		for (const [id, family] of [["ai.enhance", "enhance"], ["ai.denoise", "denoise"], ["ai.upscale2x", "upscale"], ["ai.upscale4x", "upscale"], ["ai.quality", "quality"]] as const) {
			expect(neuralEffect(id)?.family).toBe(family);
			expect(QUALITY_GROUP.has(family)).toBe(true);
		}
		expect(QUALITY_GROUP.has("retouch")).toBe(false);
		expect(QUALITY_GROUP.has("background")).toBe(false);
	});
	test("the old section ids map to the one section", () => {
		expect(LEGACY_QUALITY_SECTIONS).toEqual({ "fix.enhance": "quality.picture", "fix.denoise": "quality.picture", "ai.upscale": "quality.picture" });
	});
	test("the controls open as the clip's steps left them", () => {
		const step = (effect: string, params: Record<string, string | number> = {}) => ({ neural: { effect, params } });
		expect(qualityValuesOf([])).toBeNull();
		expect(qualityValuesOf([step("ai.retouch")])).toBeNull();
		expect(qualityValuesOf([step("ai.enhance", { strength: 1, level: 0.02 })])).toMatchObject({ clean: "light", detail: "on", size: "same" });
		expect(qualityValuesOf([step("ai.denoise", { level: 0.02 })])).toMatchObject({ clean: "light", detail: "off", size: "same" });
		expect(qualityValuesOf([step("ai.upscale4x", { scale: "4" })])).toMatchObject({ clean: "off", detail: "off", size: "4" });
		expect(qualityValuesOf([step("ai.enhance"), step("ai.upscale2x")])).toMatchObject({ clean: "light", detail: "on", size: "2" });
		expect(qualityValuesOf([step("ai.quality", { clean: "strong", detail: "off", size: "frame", factor: 1.5 })])).toMatchObject({ clean: "strong", detail: "off", size: "frame", factor: 1.5 });
	});
});

describe("stretch: how much the frame enlarges a clip", () => {
	test("contain × the clip's own scale", () => {
		expect(enlargement({ width: 1080, height: 1920 }, { width: 2160, height: 3840 })).toBe(2);
		expect(enlargement({ width: 1080, height: 1920 }, { width: 2160, height: 3840 }, 0.5)).toBe(1);
		expect(enlargement({ width: 1280, height: 720 }, { width: 1920, height: 1080 })).toBe(1.5);
		expect(enlargement({ width: 0, height: 0 }, { width: 1920, height: 1080 })).toBe(1);
	});
	test("size choice and the frame's factor", () => {
		expect(sizeFor(1)).toBe("same");
		expect(sizeFor(1.15)).toBe("same");
		expect(sizeFor(1.16)).toBe("2");
		expect(sizeFor(2.2)).toBe("2");
		expect(sizeFor(2.21)).toBe("4");
		expect(frameFactor(1)).toBe(1);
		expect(frameFactor(1.7777)).toBe(1.78);
		expect(frameFactor(6)).toBe(4);
		expect(scaledSize({ width: 1081, height: 1921 }, 2)).toEqual({ width: 2162, height: 3842 });
		expect(scaledSize({ width: 1080, height: 1920 }, 1.5)).toEqual({ width: 1620, height: 2880 });
		expect(scaledSize({ width: 360, height: 640 }, 2.67)).toEqual({ width: 962, height: 1708 });
	});
	test("which clips the frame draws bigger than their files", () => {
		const assets = [
			{ id: "hd", type: "video", width: 1080, height: 1920 },
			{ id: "uhd", type: "video", width: 2160, height: 3840 },
			{ id: "small", type: "video", width: 720, height: 1280 },
			{ id: "photo", type: "image", width: 540, height: 960 },
			{ id: "song", type: "audio" },
		];
		const tracks = [
			{
				id: "main",
				elements: [
					{ id: "a", type: "video", mediaId: "hd", params: {} },
					{ id: "b", type: "video", mediaId: "uhd", params: {} },
					{ id: "c", type: "video", mediaId: "small" },
					{ id: "d", type: "video", mediaId: "hd", params: { "transform.scaleX": 0.5 } },
					{ id: "e", type: "image", mediaId: "photo" },
				],
			},
			{ id: "music", elements: [{ id: "f", type: "audio", mediaId: "song" }] },
		];
		const out = stretchedClips(tracks, assets, { width: 2160, height: 3840 });
		expect(out.map((c) => [c.elementId, c.size])).toEqual([
			["a", "2"],
			["c", "4"],
			["e", "4"],
		]);
		expect(stretchedClips(tracks, assets, { width: 1080, height: 1920 }).map((c) => c.elementId)).toEqual(["c", "e"]);
		// a 1280×720 clip when a square 1080 frame becomes 1920×1080: listed (the aspect changed, the short side did not)
		expect(stretchedClips([{ id: "m", elements: [{ id: "w", type: "video", mediaId: "w" }] }], [{ id: "w", type: "video", width: 1280, height: 720 }], { width: 1920, height: 1080 }).length).toBe(1);
	});
	test("which clips have fewer frames than the project", () => {
		const assets = [
			{ id: "30", type: "video", fps: 30 },
			{ id: "2997", type: "video", fps: 29.97 },
			{ id: "60", type: "video", fps: 60 },
			{ id: "p", type: "image" },
		];
		const tracks = [{ id: "main", elements: ["30", "2997", "60", "p"].map((m) => ({ id: `c${m}`, type: m === "p" ? "image" : "video", mediaId: m })) }];
		expect(slowClips(tracks, assets, 60).map((c) => c.elementId)).toEqual(["c30", "c2997"]);
		expect(slowClips(tracks, assets, 30)).toEqual([]);
	});
});
