import { describe, expect, test } from "bun:test";
import type { Effect } from "@/effects/types";
import type { SceneTracks } from "@/timeline";
import { COLOR_EFFECT, sampleTimes, tracksOfElementAlone, tracksUnderLayer, withColorParams } from "../color-apply";
import { autoColorParams, colorStats, pictureOnly, scaleColorParams } from "../color-math";

// layer is balanced from the picture UNDER it and its OWN Color parameters are set, in one undo step.

const el = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, name: id, startTime: 0, duration: 1000, trimStart: 0, trimEnd: 0, ...extra });
const tracks = (): SceneTracks =>
	({
		overlay: [
			{ id: "t-title", type: "text", elements: [el("title", "text", { params: { content: "Hi" } })] },
			{ id: "t-layer", type: "effect", elements: [el("layer", "effect", { effectType: COLOR_EFFECT, params: { look: "none", exposure: 0, contrast: 0, saturation: 12 } }), el("blur", "effect", { effectType: "blur", params: { amount: 5 } })] },
			{ id: "t-over", type: "video", elements: [el("pip", "video", { mediaId: "m2", effects: [{ id: "fx1", type: COLOR_EFFECT, enabled: false, params: { exposure: 0.5, tint: 3 } }] })] },
		],
		main: { id: "t-main", type: "video", isMain: true, elements: [el("a", "video", { mediaId: "m1" }), el("b", "video", { mediaId: "m1", startTime: 1000 })], transitions: [{ id: "x" }] },
		audio: [{ id: "t-audio", type: "audio", elements: [el("song", "audio")] }],
	}) as unknown as SceneTracks;

const newEffect = (): Effect => ({ id: "new-color", type: COLOR_EFFECT, enabled: true, params: { exposure: 0, contrast: 0, temperature: 0, tint: 0, vibrance: 0 } }) as Effect;
const find = (t: SceneTracks, id: string) => [...t.overlay, t.main, ...t.audio].flatMap((track) => track.elements as unknown as Array<Record<string, unknown>>).find((e) => e.id === id) as Record<string, unknown>;

describe("what a layer is balanced from", () => {
	test("the tracks under the layer: its own track and everything above it left out", () => {
		const under = tracksUnderLayer(tracks(), "t-layer");
		expect(under?.overlay.map((t) => t.id)).toEqual(["t-over"]);
		expect(under?.main.id).toBe("t-main");
		expect(under?.main.elements.length).toBe(2);
	});
	test("the bottom overlay track sees the main track alone; a track that is no overlay sees nothing", () => {
		expect(tracksUnderLayer(tracks(), "t-over")?.overlay).toEqual([]);
		expect(tracksUnderLayer(tracks(), "t-main")).toBeNull();
		expect(tracksUnderLayer(tracks(), "nope")).toBeNull();
	});
	test("three moments of the layer's span, never past the last frame", () => {
		expect(sampleTimes(1000, 1000, 5000)).toEqual([1200, 1500, 1800]);
		expect(sampleTimes(1000, 1000, 1500)).toEqual([1200, 1500]);
		expect(sampleTimes(0, 0, 5000)).toEqual([0]);
	});
	test("an element alone: only it on the canvas, its own colour correction off, nothing else changed", () => {
		const alone = tracksOfElementAlone(tracks(), "t-over", "pip");
		expect(alone?.overlay.length).toBe(1);
		expect(alone?.overlay[0].elements.map((e) => e.id)).toEqual(["pip"]);
		expect((alone?.overlay[0].elements[0] as unknown as { effects: Effect[] }).effects).toEqual([]);
		expect(alone?.main.elements).toEqual([]);
		const onMain = tracksOfElementAlone(tracks(), "t-main", "b");
		expect(onMain?.overlay).toEqual([]);
		expect(onMain?.main.elements.map((e) => e.id)).toEqual(["b"]);
		expect(tracksOfElementAlone(tracks(), "t-main", "pip")).toBeNull();
	});
});

describe("where the result is written", () => {
	test("a colour layer: into the layer's own parameters, its other settings kept", () => {
		const before = tracks();
		const after = withColorParams(before, [{ trackId: "t-layer", elementId: "layer", params: { exposure: 0.4, contrast: 12, temperature: -8, tint: 2, vibrance: 12 } }], newEffect);
		expect(find(after, "layer").params).toEqual({ look: "none", exposure: 0.4, contrast: 12, saturation: 12, temperature: -8, tint: 2, vibrance: 12 });
		// nothing but the layer moved, and the tracks before are untouched (one snapshot each way = one ⌘Z)
		expect(find(before, "layer").params).toEqual({ look: "none", exposure: 0, contrast: 0, saturation: 12 });
		expect(after.main).toBe(before.main);
		expect(after.overlay[0]).toBe(before.overlay[0]);
		expect(find(after, "blur")).toBe(find(before, "blur"));
		expect(after.audio).toBe(before.audio);
	});
	test("an effect layer that is no colour correction is left alone", () => {
		const before = tracks();
		const after = withColorParams(before, [{ trackId: "t-layer", elementId: "blur", params: { exposure: 1 } }], newEffect);
		expect(find(after, "blur").params).toEqual({ amount: 5 });
	});
	test("a clip: into its Color effect — switched on when it had one, added when it had none", () => {
		const after = withColorParams(
			tracks(),
			[
				{ trackId: "t-over", elementId: "pip", params: { exposure: -0.2, contrast: 5 } },
				{ trackId: "t-main", elementId: "a", params: { exposure: 0.3, contrast: 9 } },
			],
			newEffect,
		);
		expect(find(after, "pip").effects).toEqual([{ id: "fx1", type: COLOR_EFFECT, enabled: true, params: { exposure: -0.2, tint: 3, contrast: 5 } }]);
		expect(find(after, "a").effects).toEqual([{ id: "new-color", type: COLOR_EFFECT, enabled: true, params: { exposure: 0.3, contrast: 9, temperature: 0, tint: 0, vibrance: 0 } }]);
		expect(find(after, "b").effects).toBeUndefined();
	});
	test("a clip with a grade node: the colour correction goes before it (the colourist's order)", () => {
		const base = tracks();
		const main = base.main as unknown as { elements: Array<Record<string, unknown>> };
		main.elements[0].effects = [{ id: "grade-1", type: "studio.grade", enabled: true, params: {} }];
		const after = withColorParams(base, [{ trackId: "t-main", elementId: "a", params: { exposure: 0.3 } }], newEffect);
		const effects = find(after, "a").effects as Effect[];
		expect(effects.map((effect) => effect.type)).toEqual(["studio.color", "studio.grade"]);
	});
	test("a clip and a layer in one change: both in the same tracks (one step)", () => {
		const after = withColorParams(
			tracks(),
			[
				{ trackId: "t-main", elementId: "a", params: { exposure: 0.3 } },
				{ trackId: "t-layer", elementId: "layer", params: { exposure: 0.1 } },
			],
			newEffect,
		);
		expect((find(after, "layer").params as Record<string, unknown>).exposure).toBe(0.1);
		expect(((find(after, "a").effects as Effect[])[0].params as Record<string, unknown>).exposure).toBe(0.3);
	});
});

/** `frames` frames of w×h RGBA: `paint(x, y)` gives [r, g, b, a]. */
function frames(w: number, h: number, paint: (x: number, y: number, f: number) => [number, number, number, number], count = 1): Uint8ClampedArray {
	const px = new Uint8ClampedArray(w * h * 4 * count);
	for (let f = 0; f < count; f++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(paint(x, y, f), (f * w * h + y * w + x) * 4);
	return px;
}

describe("the picture under a layer, as pixels", () => {
	test("black bars at the edges are no picture: a 16:9 clip on a 9:16 canvas counts by its own pixels", () => {
		// 8×8, the picture in rows 3–4 only
		const px = frames(8, 8, (_x, y) => (y === 3 || y === 4 ? [120, 130, 140, 255] : [0, 0, 0, 255]));
		const picture = pictureOnly(px, 8, 8);
		expect(picture.length).toBe(8 * 2 * 4);
		expect([...picture.slice(0, 4)]).toEqual([120, 130, 140, 255]);
		// with the bars counted in the median would be black and the correction would burn the picture out
		expect(colorStats(px).p50).toBe(0);
		expect(colorStats(picture).p50).toBeGreaterThan(0.4);
	});
	test("where nothing was drawn (transparent) is no picture, also in the middle; side bars go too", () => {
		const px = frames(8, 8, (x, y) => (x < 2 || x > 5 ? [0, 0, 0, 0] : x === 3 && y === 3 ? [0, 0, 0, 0] : [200, 100, 50, 255]));
		const picture = pictureOnly(px, 8, 8);
		expect(picture.length).toBe((4 * 8 - 1) * 4);
		for (let i = 0; i < picture.length; i += 4) expect([picture[i], picture[i + 1], picture[i + 2]]).toEqual([200, 100, 50]);
	});
	test("dark pixels inside the picture stay (only whole edge rows and columns go); an empty frame gives nothing", () => {
		const px = frames(4, 4, (x, y) => (x === 1 && y === 1 ? [0, 0, 0, 255] : [90, 90, 90, 255]));
		expect(pictureOnly(px, 4, 4).length).toBe(16 * 4);
		expect(pictureOnly(frames(4, 4, () => [0, 0, 0, 255]), 4, 4).length).toBe(0);
		expect(pictureOnly(frames(4, 4, () => [0, 0, 0, 0]), 4, 4).length).toBe(0);
	});
	test("several frames one after another: each loses its own bars", () => {
		const px = frames(4, 4, (_x, y, f) => (f === 0 ? (y === 0 ? [0, 0, 0, 255] : [80, 80, 80, 255]) : [160, 160, 160, 255]), 2);
		expect(pictureOnly(px, 4, 4).length).toBe((12 + 16) * 4);
	});
	test("a dark, blue picture under the layer gives the layer more exposure and a warmer balance", () => {
		const px = frames(16, 16, (x, y) => {
			if (y < 4 || y > 11) return [0, 0, 0, 255];
			const k = 0.75 + (0.5 * (y * 16 + x)) / 256;
			return [Math.min(255, 60 * k), Math.min(255, 75 * k), Math.min(255, 140 * k), 255];
		});
		const params = autoColorParams(colorStats(pictureOnly(px, 16, 16)));
		expect(Number(params.exposure)).toBeGreaterThan(0);
		expect(Number(params.exposure)).toBeLessThanOrEqual(1.5);
		expect(Number(params.temperature)).toBeGreaterThan(0);
		// the bars counted in: the picture reads as far darker than it is, and the exposure is pushed further
		expect(Number(autoColorParams(colorStats(px)).exposure)).toBeGreaterThan(Number(params.exposure));
	});
});

describe("strength", () => {
	const full = { exposure: 0.8, contrast: 20, temperature: -30, tint: 7, vibrance: 12 };
	test("in full it is the correction itself", () => {
		expect(scaleColorParams(full, 1)).toBe(full);
	});
	test("half way: every slider half as far, exposure on its 0.05 step", () => {
		expect(scaleColorParams(full, 0.5)).toEqual({ exposure: 0.4, contrast: 10, temperature: -15, tint: 4, vibrance: 6 });
		expect(scaleColorParams({ exposure: 0.3 }, 0.5)).toEqual({ exposure: 0.15 });
	});
	test("out of range is held to 0…1, and no −0 is left", () => {
		expect(scaleColorParams(full, 7)).toBe(full);
		expect(Object.is(scaleColorParams({ exposure: -0.01, tint: -1 }, 0.1).tint, 0)).toBe(true);
		expect(scaleColorParams(full, 0)).toEqual({ exposure: 0, contrast: 0, temperature: 0, tint: 0, vibrance: 0 });
	});
});
