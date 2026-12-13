import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementAnimations } from "@/animation/types";
import type { TimelineElement, TimelineTrack, TrackType } from "@/timeline/types";
import type { TrackHeightChoice, WaveformSizeChoice } from "@/timeline/timeline-store";
import type { MediaTime } from "@/wasm";

let computeTrackExpansionHeight: typeof import("@/timeline/components/expanded-layout").computeTrackExpansionHeight;
let getTrackExpandedRows: typeof import("@/timeline/components/expanded-layout").getTrackExpandedRows;
let computeTrackLayout: typeof import("@/timeline/components/track-layout").computeTrackLayout;
let getCumulativeHeightBefore: typeof import("@/timeline/components/track-layout").getCumulativeHeightBefore;
let getTotalTracksHeight: typeof import("@/timeline/components/track-layout").getTotalTracksHeight;
let getTrackHeight: typeof import("@/timeline/components/track-layout").getTrackHeight;
let getTrackAtY: typeof import("@/timeline/components/drop-target").getTrackAtY;
let snapPixelToDeviceGrid: typeof import("@/timeline/pixel-utils").snapPixelToDeviceGrid;
let useTimelineStore: typeof import("@/timeline/timeline-store").useTimelineStore;
let useKeyframeLanesStore: typeof import("@/timeline/keyframes/lanes-store").useKeyframeLanesStore;

beforeAll(async () => {
	await installOpenCutWasm();
	({ computeTrackExpansionHeight, getTrackExpandedRows } = await import(
		"@/timeline/components/expanded-layout"
	));
	({
		computeTrackLayout,
		getCumulativeHeightBefore,
		getTotalTracksHeight,
		getTrackHeight,
	} = await import("@/timeline/components/track-layout"));
	({ getTrackAtY } = await import("@/timeline/components/drop-target"));
	({ snapPixelToDeviceGrid } = await import("@/timeline/pixel-utils"));
	({ useTimelineStore } = await import("@/timeline/timeline-store"));
	({ useKeyframeLanesStore } = await import("@/timeline/keyframes/lanes-store"));
});

const TRACK_TYPES: readonly TrackType[] = ["video", "audio", "text", "graphic", "effect"];

function makeAnimatedChannel(): ElementAnimations {
	return {
		opacity: {
			keys: [
				{
					id: "k1",
					time: 0 as MediaTime,
					value: 1,
					segmentToNext: "linear",
					tangentMode: "auto",
				},
				{
					id: "k2",
					time: 120_000 as MediaTime,
					value: 0.5,
					segmentToNext: "linear",
					tangentMode: "auto",
				},
			],
		},
		"transform.scaleX": {
			keys: [
				{
					id: "k3",
					time: 0 as MediaTime,
					value: 1,
					segmentToNext: "linear",
					tangentMode: "auto",
				},
			],
		},
	};
}

function makeFixture(trackCount: number, clipsPerTrack: number): TimelineTrack[] {
	const tracks: TimelineTrack[] = [];
	for (let r = 0; r < trackCount; r++) {
		const type = TRACK_TYPES[r % TRACK_TYPES.length];
		const elements: TimelineElement[] = [];
		for (let c = 0; c < clipsPerTrack; c++) {
			const id = `r${r}-c${c}`;
			const withAnimation = (r === 0 || r === trackCount - 1) && c === 0;
			elements.push({
				id,
				type: type === "audio" ? "audio" : type === "text" ? "text" : "video",
				name: id,
				startTime: c * 120_000,
				duration: 120_000,
				trimStart: 0,
				trimEnd: 0,
				...(withAnimation ? { animations: makeAnimatedChannel() } : {}),
			} as unknown as TimelineElement);
		}
		tracks.push({
			id: `track-${r}`,
			type,
			name: `Track ${r}`,
			elements,
			muted: false,
			hidden: false,
		} as unknown as TimelineTrack);
	}
	return tracks;
}

class CountingSet<T> extends Set<T> {
	hasCount = 0;
	override has(value: T): boolean {
		this.hasCount++;
		return super.has(value);
	}
}

describe("PERF-04: timeline row height layout memoization & prefix offsets", () => {
	beforeEach(() => {
		useTimelineStore.setState({
			expandedElementIds: new Set<string>(),
			trackHeight: "default",
			waveformSize: 30,
		});
		useKeyframeLanesStore.setState({ extra: {}, focus: null });
	});

	test("empty expansion state performs zero membership checks across 100 tracks × 100 clips", () => {
		const tracks = makeFixture(100, 100);
		const emptyIds = new CountingSet<string>();

		const layout = computeTrackLayout({
			tracks,
			expandedElementIds: emptyIds,
			trackHeight: "default",
		});

		expect(emptyIds.hasCount).toBe(0);
		expect(layout.rows).toHaveLength(100);
		expect(layout.tops).toHaveLength(101);

		for (const track of tracks) {
			expect(computeTrackExpansionHeight({ track, expandedElementIds: emptyIds })).toBe(0);
			expect(getTrackExpandedRows({ track, expandedElementIds: emptyIds })).toEqual([]);
		}
		expect(emptyIds.hasCount).toBe(0);
	});

	test("cold 100-row pass performs at most 100 expansion calculations and 10,000 membership checks; warm reuse performs zero", () => {
		const tracks = makeFixture(100, 100);
		const expandedIds = new CountingSet<string>(["r0-c0", "r99-c0"]);

		let expansionCalls = 0;
		const measuredLayout = computeTrackLayout({
			tracks,
			trackHeight: "default",
			getExtraHeight: (index) => {
				expansionCalls++;
				return computeTrackExpansionHeight({
					track: tracks[index],
					expandedElementIds: expandedIds,
				});
			},
		});

		expect(expansionCalls).toBe(100);
		expect(expandedIds.hasCount).toBeLessThanOrEqual(10_000);
		expect(measuredLayout.rows[0].expansionHeight).toBe(72); // 2 animated lanes + "+" row = 3 × 24 px
		expect(measuredLayout.rows[99].expansionHeight).toBe(72);
		expect(measuredLayout.rows[1].expansionHeight).toBe(0);

		// Memoized default path: cold pass hits per-track expansion cache already (or fresh Set <= 10,000)
		const freshExpanded = new CountingSet<string>(["r0-c0", "r99-c0"]);
		const cold = computeTrackLayout({
			tracks,
			expandedElementIds: freshExpanded,
			trackHeight: "default",
		});
		expect(freshExpanded.hasCount).toBeLessThanOrEqual(10_000);

		// Warm pass (e.g. selection update, scroll, hover): reuses exact object with 0 checks
		const checksBeforeWarm = freshExpanded.hasCount;
		const warm = computeTrackLayout({
			tracks,
			expandedElementIds: freshExpanded,
			trackHeight: "default",
		});
		expect(warm).toBe(cold);
		expect(freshExpanded.hasCount).toBe(checksBeforeWarm);
	});

	test("all row tops, heights, and totalHeight agree exactly (<= 0.5 CSS px) across track heights, expanded lanes, extra lanes, waveform modes, reordering, undo, and DPR", () => {
		const baseTracks = makeFixture(25, 10);
		const trackHeights: TrackHeightChoice[] = ["short", "default", "tall"];
		const waveformSizes: WaveformSizeChoice[] = [30, 60, 100];

		for (const choice of trackHeights) {
			for (const waveformSize of waveformSizes) {
				useTimelineStore.setState({ trackHeight: choice, waveformSize });
				useKeyframeLanesStore.setState({
					extra: { "r0-c0": ["transform.rotate"] },
					focus: null,
				});
				const expandedIds = new Set<string>(["r0-c0", "r24-c0"]);
				useTimelineStore.setState({ expandedElementIds: expandedIds });

				const layout = computeTrackLayout({
					tracks: baseTracks,
					expandedElementIds: expandedIds,
					trackHeight: choice,
				});

				const getExtra = (i: number) =>
					computeTrackExpansionHeight({
						track: baseTracks[i],
						expandedElementIds: expandedIds,
					});

				for (let i = 0; i < baseTracks.length; i++) {
					const legacyTop = getCumulativeHeightBefore({
						tracks: baseTracks,
						trackIndex: i,
						getExtraHeight: getExtra,
					});
					const legacyHeight =
						getTrackHeight({ type: baseTracks[i].type }) + getExtra(i);

					expect(Math.abs(layout.rows[i].top - legacyTop)).toBeLessThanOrEqual(0.5);
					expect(layout.rows[i].top).toBe(legacyTop);
					expect(layout.getRowTop(i)).toBe(legacyTop);
					expect(layout.rows[i].height).toBe(legacyHeight);

					// Fractional display scales preserve exact snapped alignment
					for (const dpr of [1, 1.25, 1.5, 2]) {
						expect(
							Math.abs(
								snapPixelToDeviceGrid({ pixel: layout.rows[i].top, devicePixelRatio: dpr }) -
									snapPixelToDeviceGrid({ pixel: legacyTop, devicePixelRatio: dpr }),
							),
						).toBe(0);
					}
				}

				// Trailing new-track top matches getCumulativeHeightBefore(tracks.length)
				const legacyTrailingTop = getCumulativeHeightBefore({
					tracks: baseTracks,
					trackIndex: baseTracks.length,
					getExtraHeight: getExtra,
				});
				expect(layout.getRowTop(baseTracks.length)).toBe(legacyTrailingTop);

				const legacyTotal = getTotalTracksHeight({
					tracks: baseTracks,
					getExtraHeight: getExtra,
				});
				expect(layout.totalHeight).toBe(legacyTotal);
			}
		}

		// Reorder tracks and undo back to original order
		const reordered = [...baseTracks].reverse();
		const expanded = new Set<string>(["r0-c0"]);
		const originalLayout = computeTrackLayout({
			tracks: baseTracks,
			expandedElementIds: expanded,
			trackHeight: "default",
		});
		const reorderedLayout = computeTrackLayout({
			tracks: reordered,
			expandedElementIds: expanded,
			trackHeight: "default",
		});
		expect(reorderedLayout).not.toBe(originalLayout);
		expect(reorderedLayout.rows[reordered.length - 1].expansionHeight).toBe(
			originalLayout.rows[0].expansionHeight,
		);
		// Undo back to original array reuses cached geometry
		expect(
			computeTrackLayout({
				tracks: baseTracks,
				expandedElementIds: expanded,
				trackHeight: "default",
			}),
		).toBe(originalLayout);
	});

	test("findRowAtY O(log N) matches getTrackAtY across rows, expanded lanes, and gaps; findVisibleRowRange is exact", () => {
		const tracks = makeFixture(40, 5);
		useKeyframeLanesStore.setState({ extra: { "r0-c0": ["transform.rotate"] }, focus: null });
		const expandedIds = new Set<string>(["r0-c0", "r39-c0"]);
		useTimelineStore.setState({ expandedElementIds: expandedIds, trackHeight: "default" });

		const layout = computeTrackLayout({
			tracks,
			expandedElementIds: expandedIds,
			trackHeight: "default",
		});

		for (let i = 0; i < tracks.length; i++) {
			const row = layout.rows[i];
			// Inside row body (including expanded keyframe lanes)
			for (const sampleY of [row.top, row.top + 10, row.bottom - 1]) {
				expect(layout.findRowAtY(sampleY)).toEqual(
					getTrackAtY({ mouseY: sampleY, tracks }),
				);
			}
			// Inside gap after row i
			if (i < tracks.length - 1) {
				const gapY = row.bottom + 2;
				for (const dir of [null, "up", "down"] as const) {
					expect(layout.findRowAtY(gapY, dir)).toEqual(
						getTrackAtY({ mouseY: gapY, tracks, verticalDragDirection: dir }),
					);
				}
			}
		}

		expect(layout.findRowAtY(-5)).toBeNull();
		expect(layout.findRowAtY(layout.totalHeight + 10)).toBeNull();

		// Visible row range verification
		const viewportStart = layout.rows[10].top + 5;
		const viewportEnd = layout.rows[18].bottom - 5;
		const range = layout.findVisibleRowRange(viewportStart, viewportEnd);
		expect(range).toEqual({ startIndex: 10, endIndex: 19 });
	});

	test("100 / 1,000 / 10,000-element scaling: cold pass stays linear and warm lookups are O(1)/O(log N)", () => {
		const configs = [
			{ tracks: 100, clipsPerTrack: 1, totalElements: 100 },
			{ tracks: 100, clipsPerTrack: 10, totalElements: 1_000 },
			{ tracks: 100, clipsPerTrack: 100, totalElements: 10_000 },
		];

		for (const cfg of configs) {
			const tracks = makeFixture(cfg.tracks, cfg.clipsPerTrack);
			const expandedIds = new CountingSet<string>(["r0-c0", `r${cfg.tracks - 1}-c0`]);

			const layout = computeTrackLayout({
				tracks,
				expandedElementIds: expandedIds,
				trackHeight: "default",
			});

			// Strictly bounded by N (one scan per track), never O(N^2)
			expect(expandedIds.hasCount).toBe(cfg.totalElements);

			// 1,000 repeated O(1) top queries + O(log N) hit-tests perform zero additional membership checks
			const beforeQueries = expandedIds.hasCount;
			for (let q = 0; q < 1_000; q++) {
				const idx = q % cfg.tracks;
				expect(layout.getRowTop(idx)).toBe(layout.rows[idx].top);
				const hit = layout.findRowAtY(layout.rows[idx].top + 1);
				expect(hit?.trackIndex).toBe(idx);
			}
			expect(expandedIds.hasCount).toBe(beforeQueries);
		}
	});
});
