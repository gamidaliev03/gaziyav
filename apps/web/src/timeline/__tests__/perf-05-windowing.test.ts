import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline/types";
import type { TimelineRenderWindow } from "@/timeline/components/timeline-track";
import type { MediaTime } from "@/wasm";

let TICKS_PER_SECOND: number;
let computeRenderWindow: typeof import("@/timeline/hooks/use-render-window").computeRenderWindow;
let renderWindowToTimeRange: typeof import("@/timeline/hooks/use-render-window").renderWindowToTimeRange;
let timelineTimeToPixels: typeof import("@/timeline/pixel-utils").timelineTimeToPixels;
let getTimelinePixelsPerSecond: typeof import("@/timeline/pixel-utils").getTimelinePixelsPerSecond;
let queryElementsInWindow: typeof import("@/timeline/windowing").queryElementsInWindow;
let queryWindowedBeats: typeof import("@/timeline/windowing").queryWindowedBeats;
let DENSE_BEAT_MIN_COUNT: number;

beforeAll(async () => {
	await installOpenCutWasm();
	({ TICKS_PER_SECOND } = await import("@/wasm"));
	({ computeRenderWindow, renderWindowToTimeRange } = await import(
		"@/timeline/hooks/use-render-window"
	));
	({ timelineTimeToPixels, getTimelinePixelsPerSecond } = await import(
		"@/timeline/pixel-utils"
	));
	({ queryElementsInWindow, queryWindowedBeats, DENSE_BEAT_MIN_COUNT } = await import(
		"@/timeline/windowing"
	));
});

function makeContiguousClips(count: number, durationSeconds = 0.54): TimelineElement[] {
	const duration = Math.round(durationSeconds * TICKS_PER_SECOND);
	const clips: TimelineElement[] = new Array(count);
	for (let i = 0; i < count; i++) {
		clips[i] = {
			id: `clip-${i}`,
			type: "video",
			name: `Clip ${i}`,
			startTime: i * duration,
			duration,
			trimStart: 0,
			trimEnd: 0,
		} as unknown as TimelineElement;
	}
	return clips;
}

function naiveFilterInWindow(
	elements: readonly TimelineElement[],
	zoomLevel: number,
	renderWindow: TimelineRenderWindow,
): TimelineElement[] {
	return elements.filter((el) => {
		const left = timelineTimeToPixels({ time: el.startTime, zoomLevel });
		if (left > renderWindow.endPx) return false;
		const width = timelineTimeToPixels({ time: el.duration, zoomLevel });
		return left + width >= renderWindow.startPx;
	});
}

function makeBeatsAtBpm(durationSeconds: number, bpm = 120): number[] {
	const stepSeconds = 60 / bpm;
	const count = Math.floor(durationSeconds / stepSeconds) + 1;
	const beats: number[] = new Array(count);
	for (let i = 0; i < count; i++) {
		beats[i] = Math.round(i * stepSeconds * TICKS_PER_SECOND);
	}
	return beats;
}

describe("PERF-05: sorted element interval windowing", () => {
	test("100 / 1,000 / 10,000 contiguous clips: exact parity with naive scan and O(visible) scaling at fixed 10s viewport", () => {
		// 10-second viewport: 1000 px wide at 100 px/s (zoomLevel = 2 since BASE = 50 px/s)
		const zoomLevel = 2;
		const viewportWidth = 1000;
		const pps = getTimelinePixelsPerSecond({ zoomLevel });
		expect(pps).toBe(100);

		// Scroll into the middle of the first 50 seconds so all three corpora cover the window completely
		const renderWindow = computeRenderWindow({ viewportWidth, scrollLeft: 1_500 });
		const timeRange = renderWindowToTimeRange({ renderWindow, zoomLevel });
		expect(timeRange).not.toBeNull();

		const counts: number[] = [];
		for (const totalClips of [100, 1_000, 10_000]) {
			const elements = makeContiguousClips(totalClips, 0.54);
			const windowed = queryElementsInWindow({ elements, zoomLevel, renderWindow });
			const expected = naiveFilterInWindow(elements, zoomLevel, renderWindow);

			expect(windowed.map((e) => e.id)).toEqual(expected.map((e) => e.id));
			counts.push(windowed.length);
		}

		// Multiplying offscreen duration 10x (1,000 -> 10,000 clips) keeps visible clip count identical (0% growth <= 5%)
		expect(counts[1]).toBe(counts[2]);
		expect(counts[2]).toBeLessThan(60);
	});

	test("handles unsorted elements, long overlapping spans, dragged overrides, and pinned IDs", () => {
		const zoomLevel = 2; // 100 px/s
		const renderWindow: TimelineRenderWindow = { startPx: 1000, endPx: 2000 }; // 10s..20s

		const longSpan = {
			id: "long",
			type: "audio",
			name: "Long",
			startTime: 0,
			duration: 30 * TICKS_PER_SECOND,
			trimStart: 0,
			trimEnd: 0,
		} as unknown as TimelineElement;
		const offscreenLeft = {
			id: "left",
			type: "video",
			name: "Left",
			startTime: 1 * TICKS_PER_SECOND,
			duration: 2 * TICKS_PER_SECOND,
			trimStart: 0,
			trimEnd: 0,
		} as unknown as TimelineElement;
		const inside = {
			id: "inside",
			type: "video",
			name: "Inside",
			startTime: 12 * TICKS_PER_SECOND,
			duration: 3 * TICKS_PER_SECOND,
			trimStart: 0,
			trimEnd: 0,
		} as unknown as TimelineElement;
		const offscreenRight = {
			id: "right",
			type: "video",
			name: "Right",
			startTime: 40 * TICKS_PER_SECOND,
			duration: 2 * TICKS_PER_SECOND,
			trimStart: 0,
			trimEnd: 0,
		} as unknown as TimelineElement;

		// Deliberately unsorted
		const elements = [offscreenRight, inside, offscreenLeft, longSpan];
		const basic = queryElementsInWindow({ elements, zoomLevel, renderWindow });
		expect(new Set(basic.map((e) => e.id))).toEqual(new Set(["long", "inside"]));

		// Dragging offscreenRight into the window and inside out of the window
		const dragged = queryElementsInWindow({
			elements,
			zoomLevel,
			renderWindow,
			draggedStartTimes: new Map<string, MediaTime>([
				["right", (15 * TICKS_PER_SECOND) as MediaTime],
				["inside", (60 * TICKS_PER_SECOND) as MediaTime],
			]),
		});
		expect(new Set(dragged.map((e) => e.id))).toEqual(new Set(["long", "right"]));

		// Pinning offscreenLeft keeps it mounted
		const pinned = queryElementsInWindow({
			elements,
			zoomLevel,
			renderWindow,
			pinnedIds: new Set(["left"]),
		});
		expect(new Set(pinned.map((e) => e.id))).toEqual(new Set(["long", "inside", "left"]));
	});
});

describe("PERF-05: beat dot windowing & dense batching", () => {
	test("two-hour 120 BPM audio clip (14,400 beats) at 10s viewport mounts only visible dots and stays invariant under 10x offscreen duration", () => {
		const zoomLevel = 2; // 100 px/s => 1000 px viewport = 10 seconds
		const viewportWidth = 1000;
		const renderWindow = computeRenderWindow({ viewportWidth, scrollLeft: 20_000 }); // around t=200s

		// 12 minutes (720 s, 1,441 beats) vs 120 minutes (7,200 s, 14,401 beats): 10x offscreen duration
		const beats12m = makeBeatsAtBpm(720, 120);
		const beats120m = makeBeatsAtBpm(7_200, 120);
		expect(beats120m.length).toBeGreaterThanOrEqual(14_400);

		const res12m = queryWindowedBeats({
			beats: beats12m,
			startTime: 0,
			duration: 720 * TICKS_PER_SECOND,
			zoomLevel,
			renderWindow,
		});
		const res120m = queryWindowedBeats({
			beats: beats120m,
			startTime: 0,
			duration: 7_200 * TICKS_PER_SECOND,
			zoomLevel,
			renderWindow,
		});

		expect(res12m.runs).toHaveLength(0);
		expect(res120m.runs).toHaveLength(0);
		expect(res120m.dots.length).toBe(res12m.dots.length);
		// ~22.5s window at 2 beats/s => ~46 dots instead of 14,400!
		expect(res120m.dots.length).toBeLessThan(60);
		expect(res120m.dots.length).toBeGreaterThan(30);

		// Every returned dot lies inside the padded render window
		for (const beat of res120m.dots) {
			const px = timelineTimeToPixels({ time: beat, zoomLevel });
			expect(px).toBeGreaterThanOrEqual(renderWindow.startPx - 5);
			expect(px).toBeLessThanOrEqual(renderWindow.endPx + 5);
		}
	});

	test("the last beat lands within 1 CSS pixel both at normal zoom and in zoom-to-fit dense batching", () => {
		const durationSeconds = 7_200; // 2 hours
		const durationTicks = durationSeconds * TICKS_PER_SECOND;
		const beats = makeBeatsAtBpm(durationSeconds, 120);
		const lastBeat = beats[beats.length - 1];

		// 1) Normal 10s viewport scrolled to the end of the 2-hour clip
		const normalZoom = 2; // 100 px/s
		const clipWidthNormalPx = timelineTimeToPixels({ time: durationTicks, zoomLevel: normalZoom });
		const endWindow = computeRenderWindow({
			viewportWidth: 1000,
			scrollLeft: clipWidthNormalPx - 1000,
		});
		const endRes = queryWindowedBeats({
			beats,
			startTime: 0,
			duration: durationTicks,
			zoomLevel: normalZoom,
			renderWindow: endWindow,
		});
		expect(endRes.runs).toHaveLength(0);
		expect(endRes.dots[endRes.dots.length - 1]).toBe(lastBeat);
		const renderedLastPx = (endRes.dots[endRes.dots.length - 1] / durationTicks) * clipWidthNormalPx;
		const exactLastPx = timelineTimeToPixels({ time: lastBeat, zoomLevel: normalZoom });
		expect(Math.abs(renderedLastPx - exactLastPx)).toBeLessThanOrEqual(1);

		// 2) Zoom to fit: entire 2-hour clip in 1000 px (zoomLevel = 1000 / (7200 * 50))
		const fitZoom = 1000 / (durationSeconds * 50);
		const fitWindow = computeRenderWindow({ viewportWidth: 1000, scrollLeft: 0 });
		const fitRes = queryWindowedBeats({
			beats,
			startTime: 0,
			duration: durationTicks,
			zoomLevel: fitZoom,
			renderWindow: fitWindow,
		});
		// 14,401 overlapping beats collapse to 1 single dense run!
		expect(fitRes.dots).toHaveLength(0);
		expect(fitRes.runs).toHaveLength(1);
		expect(fitRes.runs[0].count).toBe(beats.length);
		expect(fitRes.runs[0].startBeat).toBe(beats[0]);
		expect(fitRes.runs[0].endBeat).toBe(lastBeat);

		const clipWidthFitPx = timelineTimeToPixels({ time: durationTicks, zoomLevel: fitZoom });
		const runEndPx = (fitRes.runs[0].endBeat / durationTicks) * clipWidthFitPx;
		const exactFitLastPx = timelineTimeToPixels({ time: lastBeat, zoomLevel: fitZoom });
		expect(Math.abs(runEndPx - exactFitLastPx)).toBeLessThanOrEqual(1);

		// 3) Zoom back to 10s viewport: restores individual beat dots
		const zoomBackRes = queryWindowedBeats({
			beats,
			startTime: 0,
			duration: durationTicks,
			zoomLevel: normalZoom,
			renderWindow: endWindow,
		});
		expect(zoomBackRes.runs).toHaveLength(0);
		expect(zoomBackRes.dots.length).toBeGreaterThan(20);
		expect(zoomBackRes.dots.length).toBeLessThan(60);
	});

	test("dense beat batching splits around silent gaps, handles unsorted/duplicate/out-of-range beats, and honors clip startTime shift", () => {
		const durationTicks = 600 * TICKS_PER_SECOND;
		// Two dense clusters of 100 beats each (total > DENSE_BEAT_MIN_COUNT = 150) separated by a 200s silent gap
		const clusterA = Array.from({ length: 100 }, (_, i) => i * 0.5 * TICKS_PER_SECOND);
		const clusterB = Array.from({ length: 100 }, (_, i) => (300 + i * 0.5) * TICKS_PER_SECOND);
		const rawBeats = [
			-500, // out of range (before 0)
			durationTicks + 500, // out of range (past duration)
			...clusterB,
			clusterA[0], // duplicate
			...clusterA,
		];
		expect(clusterA.length + clusterB.length).toBeGreaterThan(DENSE_BEAT_MIN_COUNT);

		// Fit 600s into 600px => 1 px/s (zoomLevel = 1 / 50 = 0.02) => beats are 0.5 px apart (< 4 px), gap is 250 px
		const zoomLevel = 0.02;
		const renderWindow: TimelineRenderWindow = { startPx: 0, endPx: 1000 };
		const res = queryWindowedBeats({
			beats: rawBeats,
			startTime: 0,
			duration: durationTicks,
			zoomLevel,
			renderWindow,
		});
		expect(res.dots).toHaveLength(0);
		expect(res.runs).toHaveLength(2);
		expect(res.runs[0]).toEqual({
			startBeat: clusterA[0],
			endBeat: clusterA[clusterA.length - 1],
			count: 100,
		});
		expect(res.runs[1]).toEqual({
			startBeat: clusterB[0],
			endBeat: clusterB[clusterB.length - 1],
			count: 100,
		});

		// Clip shifted to startTime = 100s, viewing [100s..110s] at 100px/s shows only clusterA[0..20]
		const shifted = queryWindowedBeats({
			beats: rawBeats,
			startTime: 100 * TICKS_PER_SECOND,
			duration: durationTicks,
			zoomLevel: 2,
			renderWindow: { startPx: 10_000, endPx: 11_000 },
		});
		expect(shifted.runs).toHaveLength(0);
		expect(shifted.dots[0]).toBe(0);
		expect(shifted.dots[shifted.dots.length - 1]).toBe(10 * TICKS_PER_SECOND);
		expect(shifted.dots).toHaveLength(21);
	});
});
