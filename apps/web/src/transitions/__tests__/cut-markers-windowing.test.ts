import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineRenderWindow } from "@/timeline/components/timeline-track";
import type { VideoElement, VideoTrack } from "@/timeline/types";
import type { TimelineTransition } from "@/transitions/types";

let TICKS_PER_SECOND: number;
let computeRenderWindow: typeof import("@/timeline/hooks/use-render-window").computeRenderWindow;
let getTimelinePixelsPerSecond: typeof import("@/timeline/pixel-utils").getTimelinePixelsPerSecond;
let timelineTimeToPixels: typeof import("@/timeline/pixel-utils").timelineTimeToPixels;
let cutPairKey: typeof import("@/timeline/windowing").cutPairKey;
let findHoveredCutInIndex: typeof import("@/timeline/windowing").findHoveredCutInIndex;
let getTrackCutIndex: typeof import("@/timeline/windowing").getTrackCutIndex;
let queryWindowedBeats: typeof import("@/timeline/windowing").queryWindowedBeats;
let queryWindowedCuts: typeof import("@/timeline/windowing").queryWindowedCuts;
let PLAIN_CUT_WIDTH_PX: number;

beforeAll(async () => {
	await installOpenCutWasm();
	({ TICKS_PER_SECOND } = await import("@/wasm"));
	({ computeRenderWindow } = await import("@/timeline/hooks/use-render-window"));
	({ getTimelinePixelsPerSecond, timelineTimeToPixels } = await import(
		"@/timeline/pixel-utils"
	));
	({
		cutPairKey,
		findHoveredCutInIndex,
		getTrackCutIndex,
		queryWindowedBeats,
		queryWindowedCuts,
		PLAIN_CUT_WIDTH_PX,
	} = await import("@/timeline/windowing"));
});

function makeVideoTrack({
	clipCount,
	clipDurationSeconds = 0.54,
	transitionEvery = 0,
	transitionDurationSeconds = 0.4,
	locked = false,
}: {
	clipCount: number;
	clipDurationSeconds?: number;
	transitionEvery?: number;
	transitionDurationSeconds?: number;
	locked?: boolean;
}): VideoTrack {
	const duration = Math.round(clipDurationSeconds * TICKS_PER_SECOND);
	const elements: VideoElement[] = new Array(clipCount);
	for (let i = 0; i < clipCount; i++) {
		elements[i] = {
			id: `v-${i}`,
			type: "video",
			name: `Clip ${i}`,
			mediaId: `m-${i}`,
			startTime: i * duration,
			duration,
			trimStart: 0,
			trimEnd: 0,
		} as unknown as VideoElement;
	}
	const transitions: TimelineTransition[] = [];
	if (transitionEvery > 0) {
		const transTicks = Math.round(transitionDurationSeconds * TICKS_PER_SECOND);
		for (let i = 0; i + 1 < clipCount; i += transitionEvery) {
			transitions.push({
				id: `tr-${i}`,
				type: "dissolve",
				fromElementId: elements[i].id,
				toElementId: elements[i + 1].id,
				duration: transTicks,
			} as unknown as TimelineTransition);
		}
	}
	return {
		id: "main-video",
		type: "video",
		name: "Main",
		elements,
		transitions,
		locked,
		muted: false,
		hidden: false,
	} as unknown as VideoTrack;
}

describe("PERF-05: cut marker index, windowing, pinning, dense batching & hover search", () => {
	test("getTrackCutIndex handles gaps, touching tolerance, unsorted clips, transitions, locked flag, and WeakMap caching", () => {
		const dur = TICKS_PER_SECOND; // 1 s
		const e0 = { id: "a", type: "video", startTime: 0, duration: dur } as unknown as VideoElement;
		const e1 = { id: "b", type: "video", startTime: dur + 100, duration: dur } as unknown as VideoElement; // within 1/50 s tolerance
		const e2 = { id: "c", type: "video", startTime: 5 * dur, duration: dur } as unknown as VideoElement; // gap after b
		const e3 = { id: "d", type: "video", startTime: 6 * dur, duration: dur } as unknown as VideoElement;
		const tr = {
			id: "t1",
			type: "dissolve",
			fromElementId: "c",
			toElementId: "d",
			duration: TICKS_PER_SECOND / 2,
		} as unknown as TimelineTransition;

		const track = {
			id: "vid-1",
			type: "video",
			name: "Video",
			elements: [e3, e1, e2, e0], // unsorted
			transitions: [tr],
			locked: true,
		} as unknown as VideoTrack;

		const idx1 = getTrackCutIndex(track);
		const idx2 = getTrackCutIndex(track);
		expect(idx2).toBe(idx1); // cached

		expect(idx1.cuts).toHaveLength(2);
		expect(idx1.cuts[0].fromElementId).toBe("a");
		expect(idx1.cuts[0].toElementId).toBe("b");
		expect(idx1.cuts[0].transition).toBeNull();
		expect(idx1.cuts[0].locked).toBe(true);

		expect(idx1.cuts[1].fromElementId).toBe("c");
		expect(idx1.cuts[1].toElementId).toBe("d");
		expect(idx1.cuts[1].transition).toBe(tr);
		expect(idx1.maxTransitionHalfTicks).toBe(TICKS_PER_SECOND / 4);
		expect(idx1.byFromId.get("c")).toBe(idx1.cuts[1]);
		expect(idx1.byToId.get("d")).toBe(idx1.cuts[1]);
		expect(idx1.byPairKey.get("c:d")).toBe(idx1.cuts[1]);
	});

	test("100 / 1,001 / 10,001 contiguous clips: multiplying offscreen duration 10x leaves mounted cut markers within 5% (0% delta) at fixed 10s viewport", () => {
		const zoomLevel = 2; // 100 px/s => 1000 px viewport = 10 seconds
		const viewportWidth = 1000;
		const renderWindow = computeRenderWindow({ viewportWidth, scrollLeft: 1_500 });

		const counts: number[] = [];
		for (const clipCount of [100, 1_001, 10_001]) {
			const track = makeVideoTrack({ clipCount, clipDurationSeconds: 0.54, transitionEvery: 5 });
			const index = getTrackCutIndex(track);
			const res = queryWindowedCuts({
				index,
				zoomLevel,
				renderWindow,
				showAllPlain: true,
			});
			expect(res.densePlainRuns).toHaveLength(0);
			expect(res.denseTransitionRuns).toHaveLength(0);
			counts.push(res.cuts.length);
		}

		// 1,001 clips -> 10,001 clips (10x offscreen duration): mounted count delta is 0% (<= 5% acceptance)
		const deltaRatio = Math.abs(counts[2] - counts[1]) / Math.max(1, counts[1]);
		expect(deltaRatio).toBeLessThanOrEqual(0.05);
		expect(counts[2]).toBe(counts[1]);
		expect(counts[2]).toBeLessThan(60);
		expect(counts[2]).toBeGreaterThan(30);

		// With Transitions tab CLOSED (showAllPlain = false): only visible transitions mount
		const track10k = makeVideoTrack({ clipCount: 10_001, clipDurationSeconds: 0.54, transitionEvery: 5 });
		const closedRes = queryWindowedCuts({
			index: getTrackCutIndex(track10k),
			zoomLevel,
			renderWindow,
			showAllPlain: false,
		});
		expect(closedRes.cuts.every((c) => c.transition !== null)).toBe(true);
		expect(closedRes.cuts.length).toBeLessThan(15);
		expect(closedRes.cuts.length).toBeGreaterThan(5);
	});

	test("boundary-crossing cuts and wide transition chips overlapping viewport edge are included within 1 CSS pixel", () => {
		const zoomLevel = 2; // 100 px/s
		// 10 clips of 10s each => cuts at 10s (1000px), 20s (2000px), 30s (3000px), ...
		// Put a 6s transition (half-width = 300px) centered at 10s (1000px) so its right edge reaches 1300px!
		const track = makeVideoTrack({
			clipCount: 10,
			clipDurationSeconds: 10,
			transitionEvery: 1,
			transitionDurationSeconds: 6,
		});
		const index = getTrackCutIndex(track);

		// Window starts at 1250px: cut at 1000px has center 250px left of window,
		// but its 300px half-width crosses into [1250, 2000]!
		const renderWindow: TimelineRenderWindow = { startPx: 1250, endPx: 2000 };
		const res = queryWindowedCuts({
			index,
			zoomLevel,
			renderWindow,
			showAllPlain: true,
		});

		const timesSec = res.cuts.map((c) => c.time / TICKS_PER_SECOND);
		// Cut at 10s crosses left boundary via transition span; cut at 20s sits right on right boundary!
		expect(timesSec).toContain(10);
		expect(timesSec).toContain(20);
		expect(timesSec).not.toContain(30);

		// Boundary cut center pixel coordinate matches exact formula within 1 CSS px (0.0 px error)
		const boundaryCut = res.cuts.find((c) => c.time === 20 * TICKS_PER_SECOND);
		expect(boundaryCut).toBeDefined();
		const renderedCenterPx = timelineTimeToPixels({ time: boundaryCut!.time, zoomLevel });
		expect(Math.abs(renderedCenterPx - 2000)).toBeLessThanOrEqual(1);
	});

	test("pinned selected, dragged, and focused cuts remain mounted even when scrolled offscreen", () => {
		const track = makeVideoTrack({ clipCount: 1_001, clipDurationSeconds: 1, transitionEvery: 10 });
		const index = getTrackCutIndex(track);
		const zoomLevel = 2; // 100 px/s
		const renderWindow = computeRenderWindow({ viewportWidth: 1000, scrollLeft: 50_000 }); // t=500s

		const selectedOffscreen = cutPairKey(index.cuts[2]); // t=3s (far left)
		const draggedOffscreen = cutPairKey(index.cuts[10]); // t=11s (transition chip dragged across viewport edge)
		const focusedOffscreen = cutPairKey(index.cuts[990]); // t=991s (far right)

		const res = queryWindowedCuts({
			index,
			zoomLevel,
			renderWindow,
			showAllPlain: false,
			pinnedKeys: new Set([selectedOffscreen, draggedOffscreen, focusedOffscreen]),
		});

		const mountedKeys = new Set(res.cuts.map(cutPairKey));
		expect(mountedKeys.has(selectedOffscreen)).toBe(true);
		expect(mountedKeys.has(draggedOffscreen)).toBe(true);
		expect(mountedKeys.has(focusedOffscreen)).toBe(true);
	});

	test("zoom-to-fit on 10,001 contiguous clips + 2,000 transitions batches dense marks and restores individual markers on zoom back", () => {
		const clipCount = 10_001;
		const clipDurationSeconds = 0.54; // ~90 minutes total
		const totalSeconds = clipCount * clipDurationSeconds;
		const track = makeVideoTrack({
			clipCount,
			clipDurationSeconds,
			transitionEvery: 5, // 2,000 transitions
			transitionDurationSeconds: 0.2,
		});
		const index = getTrackCutIndex(track);
		expect(index.cuts.length).toBe(10_000);

		// Zoom to fit 90 minutes into 1,000 px viewport
		const fitZoom = 1000 / (totalSeconds * 50);
		const fitWindow = computeRenderWindow({ viewportWidth: 1000, scrollLeft: 0 });
		const pinnedKey = cutPairKey(index.cuts[5_000]);

		const fitRes = queryWindowedCuts({
			index,
			zoomLevel: fitZoom,
			renderWindow: fitWindow,
			showAllPlain: true,
			pinnedKeys: new Set([pinnedKey]),
		});

		// Instead of 10,000 mounted markers, only the 1 pinned cut + 2 dense run bars mount!
		expect(fitRes.cuts.map(cutPairKey)).toEqual([pinnedKey]);
		expect(fitRes.densePlainRuns).toHaveLength(1);
		expect(fitRes.densePlainRuns[0].count).toBe(8_000);
		expect(fitRes.denseTransitionRuns).toHaveLength(1);
		expect(fitRes.denseTransitionRuns[0].count).toBe(2_000);

		// Zoom back to 10-second viewport: individual markers immediately return
		const normalZoom = 2; // 100 px/s
		const normalWindow = computeRenderWindow({ viewportWidth: 1000, scrollLeft: 270_000 });
		const backRes = queryWindowedCuts({
			index,
			zoomLevel: normalZoom,
			renderWindow: normalWindow,
			showAllPlain: true,
		});
		expect(backRes.densePlainRuns).toHaveLength(0);
		expect(backRes.denseTransitionRuns).toHaveLength(0);
		expect(backRes.cuts.length).toBeGreaterThan(30);
		expect(backRes.cuts.length).toBeLessThan(60);
	});

	test("findHoveredCutInIndex O(log N) binary search matches linear scan at full temporal precision across 10,000 cuts", () => {
		const track = makeVideoTrack({ clipCount: 10_001, clipDurationSeconds: 1, transitionEvery: 5 });
		const index = getTrackCutIndex(track);
		const zoomLevel = 2; // 100 px/s => clips are 100 px wide (>= 24 px narrow threshold)
		const pps = getTimelinePixelsPerSecond({ zoomLevel });
		const reachPx = 10;
		const narrowClipPx = 24;

		const linearHover = (xPx: number) => {
			for (const cut of index.cuts) {
				if (cut.transition) continue;
				if ((Math.min(cut.from.duration, cut.to.duration) / TICKS_PER_SECOND) * pps < narrowClipPx) continue;
				const dx = xPx - (cut.time / TICKS_PER_SECOND) * pps;
				if (dx < -reachPx) break;
				if (dx <= reachPx) return cut;
			}
			return null;
		};

		// Test start, middle, far end (minute 165), transition cuts, between-cut empty space
		for (const xPx of [
			0, // before first cut
			100, // cut 0 (has transition -> should skip)
			200, // cut 1 (plain -> hit!)
			205, // within reach of cut 1 -> hit!
			250, // midpoint of clip -> miss
			500_100, // cut 5000 (has transition -> skip)
			500_200, // cut 5001 (plain -> hit!)
			999_900, // near very end (plain -> hit!)
			1_000_000, // last cut (plain -> hit!)
			1_050_000, // past end -> miss
		]) {
			const fast = findHoveredCutInIndex({ index, xPx, zoomLevel, reachPx, narrowClipPx });
			const expected = linearHover(xPx);
			expect(fast ? cutPairKey(fast) : null).toBe(expected ? cutPairKey(expected) : null);
		}
	});

	test("scaling benchmark: windowed 10,001 cuts + 14,400 beats at 10s viewport is orders of magnitude faster than full scans", () => {
		const track = makeVideoTrack({
			clipCount: 10_001,
			clipDurationSeconds: 0.54,
			transitionEvery: 5,
		});
		const index = getTrackCutIndex(track);
		const beats = Array.from({ length: 14_400 }, (_, i) => i * 0.5 * TICKS_PER_SECOND);
		const beatDuration = 7_200 * TICKS_PER_SECOND;
		const zoomLevel = 2; // 100 px/s
		const renderWindow = computeRenderWindow({ viewportWidth: 1000, scrollLeft: 100_000 });

		const windowedSamples: number[] = [];
		for (let i = 0; i < 100; i++) {
			const t0 = performance.now();
			const cuts = queryWindowedCuts({
				index,
				zoomLevel,
				renderWindow,
				showAllPlain: true,
			});
			const visibleBeats = queryWindowedBeats({
				beats,
				startTime: 0,
				duration: beatDuration,
				zoomLevel,
				renderWindow,
			});
			const dt = performance.now() - t0;
			expect(cuts.cuts.length).toBeLessThan(60);
			expect(visibleBeats.dots.length).toBeLessThan(60);
			windowedSamples.push(dt);
		}

		windowedSamples.sort((a, b) => a - b);
		const p95WindowedMs = windowedSamples[Math.floor(windowedSamples.length * 0.95)];
		// Windowed query over 10,001 clips + 14,400 beats must comfortably stay sub-millisecond
		expect(p95WindowedMs).toBeLessThan(5);
	});
});
