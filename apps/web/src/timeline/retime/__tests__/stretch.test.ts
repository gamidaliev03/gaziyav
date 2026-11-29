// Rate stretch (WISH 114): an edge dragged to a new place changes the clip's speed so the SAME piece of the source
// fills the new length — the source range is never touched; the update pipeline gives exactly the length asked for.
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { RetimeConfig, SceneTracks, TimelineElement } from "@/timeline/types";

let stretchClip: typeof import("@/timeline/retime/stretch").stretchClip;
let sourceSpanOf: typeof import("@/timeline/retime/stretch").sourceSpanOf;
let isRetimableClip: typeof import("@/timeline/retime/stretch").isRetimableClip;
let stretchPatch: typeof import("@/timeline/retime/stretch-controller").stretchPatch;
let applyElementUpdate: typeof import("@/timeline/update-pipeline").applyElementUpdate;
let buildCurve: typeof import("@/retime/curve").buildCurve;
let getCurveTable: typeof import("@/retime/curve").getCurveTable;

beforeAll(async () => {
	await installOpenCutWasm();
	({ stretchClip, sourceSpanOf, isRetimableClip } = await import("@/timeline/retime/stretch"));
	({ stretchPatch } = await import("@/timeline/retime/stretch-controller"));
	({ applyElementUpdate } = await import("@/timeline/update-pipeline"));
	({ buildCurve, getCurveTable } = await import("@/retime/curve"));
});

const S = 120_000;
const FPS = { numerator: 30, denominator: 1 };
const FRAME = S / 30;
type Clip = Extract<TimelineElement, { type: "video" }>;
const clip = (over: Partial<Clip> & { retime?: RetimeConfig } = {}): Clip =>
	({ id: "a", name: "a", type: "video", mediaId: "m", startTime: 10 * S, duration: 4 * S, trimStart: 1 * S, trimEnd: 5 * S, sourceDuration: 10 * S, params: {}, ...over }) as unknown as Clip;
const tracksWith = (element: TimelineElement): SceneTracks => ({ overlay: [], main: { id: "main", name: "main", type: "video", elements: [element], muted: false, hidden: false }, audio: [] }) as unknown as SceneTracks;
/** The clip after the command's own update of it (the length comes from the speed there). */
const committed = (element: Clip, side: "left" | "right", result: ReturnType<typeof stretchClip>) =>
	applyElementUpdate({ element, patch: stretchPatch(side, result), context: { tracks: tracksWith(element), trackId: "overlay" } }) as Clip;

describe("the right edge", () => {
	test("dragged out to twice the length: 50 %, the start and the source range stay", () => {
		const element = clip();
		const result = stretchClip({ element, side: "right", delta: 4 * S, fps: FPS });
		expect([result.changed, result.rate, result.duration, result.startTime]).toEqual([true, 0.5, 8 * S, 10 * S]);
		const after = committed(element, "right", result);
		expect([after.duration, after.startTime, after.trimStart, after.trimEnd, after.retime?.rate]).toEqual([8 * S, 10 * S, 1 * S, 5 * S, 0.5]);
	});
	test("pushed in to half the length: 200 %", () => {
		const result = stretchClip({ element: clip(), side: "right", delta: -2 * S, fps: FPS });
		expect([result.rate, result.duration]).toEqual([2, 2 * S]);
	});
	test("the edge lands on a frame, and the speed is the one that fits it", () => {
		const element = clip();
		const result = stretchClip({ element, side: "right", delta: 1.013 * S, fps: FPS });
		expect((result.startTime + result.duration) % FRAME).toBe(0);
		expect(result.rate).toBeCloseTo((4 * S) / result.duration, 12);
		expect(Number(committed(element, "right", result).duration)).toBe(result.duration);
	});
	test("a snapped edge keeps its exact time", () => {
		const result = stretchClip({ element: clip(), side: "right", delta: 1234, fps: FPS, exact: true });
		expect(result.duration).toBe(4 * S + 1234);
	});
	test("it stops at the next clip: nothing is trimmed to fit", () => {
		const element = clip();
		const result = stretchClip({ element, side: "right", delta: 20 * S, fps: FPS, rightBound: 16 * S });
		expect([result.limited, result.duration]).toEqual([true, 6 * S]);
		const after = committed(element, "right", result);
		expect([after.startTime + after.duration, after.trimStart, after.trimEnd]).toEqual([16 * S, 1 * S, 5 * S]);
	});
	test("no slower than 10 % and no faster than 1000 %", () => {
		const slow = stretchClip({ element: clip(), side: "right", delta: 1000 * S, fps: FPS });
		expect([slow.limited, slow.duration, Number(slow.rate.toFixed(6))]).toEqual([true, 40 * S, 0.1]);
		const fast = stretchClip({ element: clip(), side: "right", delta: -1000 * S, fps: FPS });
		expect([fast.limited, fast.duration, Number(fast.rate.toFixed(6))]).toEqual([true, 0.4 * S, 10]);
	});
	test("a drag that goes nowhere changes nothing (no step), whatever the speed", () => {
		for (const retime of [undefined, { rate: 0.5 }, { rate: 3.7 }, { rate: 15 }] as Array<RetimeConfig | undefined>) {
			const element = clip({ retime, duration: Math.round((4 * S) / (retime?.rate ?? 1)) as never });
			expect(stretchClip({ element, side: "right", delta: 0, fps: FPS }).changed).toBe(false);
			expect(stretchClip({ element, side: "left", delta: 0, fps: FPS }).changed).toBe(false);
		}
		// less than half a frame: the edge lands on the frame it is on
		expect(stretchClip({ element: clip(), side: "right", delta: 10, fps: FPS }).changed).toBe(false);
		expect(stretchClip({ element: clip({ duration: (8 * S) as never, retime: { rate: 0.5 } }), side: "right", delta: -FRAME / 3, fps: FPS }).changed).toBe(false);
	});
});

describe("back to normal speed", () => {
	const slowed = () => clip({ duration: (8 * S) as never, retime: { rate: 0.5 } });
	test("near the clip's own length the edge takes it: 100 %, and the retime is gone", () => {
		const element = slowed();
		const result = stretchClip({ element, side: "right", delta: -4 * S + 3 * FRAME, fps: FPS, detent: 4 * FRAME });
		expect([result.changed, result.rate, result.duration, result.retime]).toEqual([true, 1, 4 * S, undefined]);
		expect(committed(element, "right", result).retime).toBeUndefined();
	});
	test("outside the stop it is the speed that fits", () => {
		const result = stretchClip({ element: slowed(), side: "right", delta: -4 * S + 9 * FRAME, fps: FPS, detent: 4 * FRAME });
		expect(result.duration).toBe(4 * S + 9 * FRAME);
		expect(result.rate).toBeLessThan(1);
	});
	test("what the clip keeps beside its speed stays (optical flow), and so does keep pitch", () => {
		const element = clip({ duration: (8 * S) as never, retime: { rate: 0.5, smooth: true, maintainPitch: true } });
		const result = stretchClip({ element, side: "right", delta: -2 * S, fps: FPS });
		expect(result.retime).toEqual({ smooth: true, rate: (4 * S) / (6 * S), maintainPitch: true });
	});
});

describe("the left edge", () => {
	test("the end stays, the start moves: pulled out by the clip's length it is 50 %", () => {
		const element = clip();
		const result = stretchClip({ element, side: "left", delta: -4 * S, fps: FPS });
		expect([result.rate, result.duration, result.startTime]).toEqual([0.5, 8 * S, 6 * S]);
		const after = committed(element, "left", result);
		expect([after.startTime, after.duration, after.trimStart, after.trimEnd].map(Number)).toEqual([6 * S, 8 * S, 1 * S, 5 * S]);
	});
	test("it stops at the clip before it and at the timeline's start", () => {
		const bounded = stretchClip({ element: clip(), side: "left", delta: -9 * S, fps: FPS, leftBound: 7 * S });
		expect([bounded.limited, bounded.startTime, bounded.duration]).toEqual([true, 7 * S, 7 * S]);
		const atZero = stretchClip({ element: clip({ startTime: (2 * S) as never }), side: "left", delta: -9 * S, fps: FPS });
		expect([atZero.limited, atZero.startTime, atZero.duration]).toEqual([true, 0, 6 * S]);
	});
});

describe("a speed ramp", () => {
	test("keeps its shape: every point by the same factor, the average the one that fits", () => {
		const curve = buildCurve("flashIn");
		const table = getCurveTable(curve);
		const span = 6 * S;
		const element = clip({ sourceDuration: undefined, trimEnd: 0 as never, duration: Math.round(span / table.rate) as never, retime: { mode: "curve", curve, rate: table.rate, maintainPitch: true } });
		const result = stretchClip({ element, side: "right", delta: element.duration, fps: FPS });
		expect(result.changed).toBe(true);
		expect(result.retime?.mode).toBe("curve");
		const ratios = (result.retime?.curve?.points ?? []).map((p, i) => p.y / curve.points[i].y);
		for (const ratio of ratios) expect(ratio).toBeCloseTo(0.5, 2);
		expect(result.rate).toBeCloseTo(table.rate / 2, 2);
		// the length the command gives it is the one the drag showed
		expect(Number(committed(element, "right", result).duration)).toBe(result.duration);
		expect(Math.abs(result.duration - 2 * element.duration)).toBeLessThan(0.01 * element.duration);
	});
	test("no further than its slowest point at 10 %", () => {
		const curve = buildCurve("hero"); // slowest 0.3×
		const table = getCurveTable(curve);
		const element = clip({ sourceDuration: undefined, trimEnd: 0 as never, duration: (4 * S) as never, retime: { mode: "curve", curve, rate: table.rate } });
		const result = stretchClip({ element, side: "right", delta: 1000 * S, fps: FPS });
		expect(result.limited).toBe(true);
		expect(Math.min(...(result.retime?.curve?.points ?? []).map((p) => p.y))).toBeGreaterThanOrEqual(0.1);
	});
});

describe("what can be stretched", () => {
	test("video and sound have a speed; a photo, a title and a layer do not", () => {
		const kinds = ["video", "audio", "image", "text", "effect", "sticker", "graphic"].map((type) => isRetimableClip({ type } as TimelineElement));
		expect(kinds).toEqual([true, true, false, false, false, false, false]);
	});
	test("the source a clip plays: by its file when known, else by its length and speed", () => {
		expect(sourceSpanOf(clip())).toBe(4 * S);
		expect(sourceSpanOf(clip({ sourceDuration: undefined, duration: (8 * S) as never, retime: { rate: 0.5 } }))).toBe(4 * S);
	});
});
