import { describe, expect, test } from "bun:test";
import { coveredFrames, fitsOnDisk, layerDiskBytes, layerTimeouts, planGroups, TOP_TRACK } from "../layer-groups";
import type { MontageItem } from "../types";

const item = (id: string, zTrack: string | undefined, from: number, dur: number): MontageItem => ({ id, zTrack, kind: "HookTitle", from, dur, props: {} });
const order = ["top", "mid", "main"];

describe("AI layers as clips: groups", () => {
	test("export: every layer is in a group, stretched by gaps, order kept", () => {
		const items = [item("a", "top", 0, 2), item("b", "top", 4, 1), item("c", "top", 600, 3), item("d", "mid", 1, 1), item("e", undefined, 0, 1), item("f", "gone", 2, 1)];
		const groups = planGroups({ items, order, all: true, covered: () => false });
		const ids = groups.map((g) => `${g.zTrack}:${g.items.map((i) => i.id).join("")}`).sort();
		// a+b (gap 2 s ≤ 3 s) share a render, c ten minutes later is its own; no-track and unknown-track layers go on top
		expect(ids).toEqual([":ef", "mid:d", "top:ab", "top:c"].sort());
		expect(groups.flatMap((g) => g.items).length).toBe(items.length);
		expect(groups.find((g) => g.zTrack === TOP_TRACK)?.items.map((i) => i.id)).toEqual(["e", "f"]);
	});

	test("preview: only covered stretches below the top track", () => {
		const items = [item("a", "top", 0, 2), item("b", "mid", 0, 1), item("c", "mid", 30, 1)];
		const groups = planGroups({ items, order, all: false, covered: (s) => s.some((i) => i.id === "c") });
		expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([["c"]]);
	});

	test("within a stretch the flattened order (top first) is kept, not the time order", () => {
		const items = [item("late", "mid", 2, 1), item("early", "mid", 0, 3)];
		const [g] = planGroups({ items, order, all: true, covered: () => true });
		expect(g.items.map((i) => i.id)).toEqual(["late", "early"]);
	});
});

describe("AI layers as clips: limits", () => {
	test("time limits grow with length and size, never below the old ones", () => {
		expect(layerTimeouts(30, 1920, 1080)).toEqual({ render: 1800, convert: 600 });
		const ten = layerTimeouts(10 * 60 * 30, 1920, 1080);
		expect(ten.render).toBe(9000);
		expect(ten.convert).toBe(1800);
		expect(layerTimeouts(10 * 60 * 30, 3840, 2160).render).toBe(36000);
	});

	test("disk guard: a ten-minute 1080p layer needs ~20 GB (ProRes + clips) and is refused on a nearly full disk", () => {
		const frames = 10 * 60 * 30;
		const gb = layerDiskBytes(frames, 1920, 1080) / 1e9;
		expect(gb).toBeGreaterThan(15);
		expect(gb).toBeLessThan(25);
		expect(fitsOnDisk(12e9, frames, 1920, 1080)).toBe(false);
		expect(fitsOnDisk(100e9, frames, 1920, 1080)).toBe(true);
		expect(fitsOnDisk(null, frames, 1920, 1080)).toBe(true);
	});

	test("covered frames sit on the frame grid without float drift", () => {
		// 0.1 s × 30 = 3.0000000000000004: frame 3, not 4; an end at exactly 3 s is frame 89
		expect(coveredFrames({ items: [{ from: 0.1, dur: 2.9 }], fps: 30, durationInFrames: 200 })).toEqual([3, 89]);
		expect(coveredFrames({ items: [{ from: 0, dur: 1 }], fps: 30, durationInFrames: 10 })).toEqual([0, 9]);
	});
});
