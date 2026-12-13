// ⌘B / ⇧⌘B (tlfix A2b, the lead 14.11): with a selection the selected clips under the playhead; with nothing selected the
// main track's clip only; ⇧⌘B every unlocked track; a locked track never; a playhead on an edge cuts nothing.
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks } from "@/timeline/types";

let frameSplit: typeof import("@/timeline/split-targets").frameSplit;
let stepFrameTime: typeof import("@/timeline/frame-grid").stepFrameTime;
let mediaTime: typeof import("@/wasm").mediaTime;
let splitTargets: typeof import("@/timeline/split-targets").splitTargets;
beforeAll(async () => {
	await installOpenCutWasm();
	({ splitTargets, frameSplit } = await import("@/timeline/split-targets"));
	({ stepFrameTime } = await import("@/timeline/frame-grid"));
	({ mediaTime } = await import("@/wasm"));
});

const S = 120000;
const el = (id: string, start: number, len: number) => ({ id, type: "video", startTime: start * S, duration: len * S, trimStart: 0, trimEnd: 0, params: {} });
const tracks = (lockAudio = false) =>
	({
		main: { id: "M", type: "video", elements: [el("m1", 0, 8), el("m2", 8, 6)] },
		overlay: [{ id: "O", type: "video", elements: [el("photo", 2, 5)] }],
		audio: [{ id: "A", type: "audio", locked: lockAudio, elements: [el("tone", 0, 5)] }],
	}) as unknown as SceneTracks;
const ids = (refs: { elementId: string }[]) => refs.map((r) => r.elementId).sort();

describe("what ⌘B and ⇧⌘B cut", () => {
	test("⌘B, nothing selected: the main track's clip only (the photo and the sound over it stay whole)", () => {
		expect(ids(splitTargets({ tracks: tracks(), time: 3 * S, selected: [], all: false }))).toEqual(["m1"]);
	});
	test("⌘B with a selection: the selected clips under the playhead, nothing else", () => {
		expect(ids(splitTargets({ tracks: tracks(), time: 3 * S, selected: [{ trackId: "O", elementId: "photo" }, { trackId: "M", elementId: "m2" }], all: false }))).toEqual(["photo"]);
	});
	test("⇧⌘B: every clip under the playhead on every unlocked track", () => {
		expect(ids(splitTargets({ tracks: tracks(), time: 3 * S, selected: [], all: true }))).toEqual(["m1", "photo", "tone"]);
		expect(ids(splitTargets({ tracks: tracks(true), time: 3 * S, selected: [], all: true }))).toEqual(["m1", "photo"]);
	});
	test("a playhead on a cut cuts nothing; a locked main track nothing", () => {
		expect(splitTargets({ tracks: tracks(), time: 8 * S, selected: [], all: false })).toEqual([]);
		const locked = { ...tracks(), main: { ...tracks().main, locked: true } } as unknown as SceneTracks;
		expect(splitTargets({ tracks: locked, time: 3 * S, selected: [], all: false })).toEqual([]);
	});
});

for (const numerator of [24_000, 30_000]) {
	const fps = { numerator, denominator: 1001 };
	const frame = numerator === 24_000 ? 5005 : 4004;
	const t = (ticks: number) => mediaTime({ ticks });

	test(`at ${numerator}/1001 the arrows, split and blade agree after changing project FPS`, () => {
		// A playhead at exactly 2 s in a 30 fps project is now 240 ticks before a frame.
		const time = t(2 * S);
		const duration = t(14 * S);
		const aligned = 240_240;
		const right = stepFrameTime({ time, fps, duration, direction: 1 });
		expect(right).toBe(t(aligned + frame));
		expect(stepFrameTime({ time: right, fps, duration, direction: -1 })).toBe(t(aligned));
		expect(stepFrameTime({ time, fps, duration, direction: -1 })).toBe(t(aligned - frame));
		const args = { tracks: tracks(), fps, selected: [], all: false };
		expect(frameSplit({ ...args, time }).splitTime).toBe(t(aligned));
		const split = frameSplit({ ...args, time: right, all: true });
		expect(split.splitTime).toBe(t(aligned + frame));
		expect(ids(split.elements)).toEqual(["m1", "photo", "tone"]);
		// A cut exactly at an original edge must not cut the clip rounded into.
		expect(frameSplit({ ...args, time: t(8 * S) }).elements).toEqual([]);
		expect(frameSplit({ ...args, time: t(8 * S - 1) }).elements).toEqual([]);
		expect(frameSplit({ ...args, time: t(1) }).elements).toEqual([]);
		expect(ids(frameSplit({ ...args, time, all: true }).elements)).toEqual(["m1", "tone"]);
	});

	test(`stepping at ${numerator}/1001 respects zero, a partial last frame and a long timeline`, () => {
		const last = 200_000 * frame;
		const duration = t(last + 1);
		expect(stepFrameTime({ time: t(0), fps, duration, direction: -1 })).toBe(t(0));
		expect(stepFrameTime({ time: t(last), fps, duration, direction: 1 })).toBe(duration);
		expect(stepFrameTime({ time: duration, fps, duration, direction: -1 })).toBe(t(last));
		let time = t(last);
		for (let i = 0; i < 1000; i++) time = stepFrameTime({ time, fps, duration, direction: -1 });
		expect(time).toBe(t(199_000 * frame));
	});
}
