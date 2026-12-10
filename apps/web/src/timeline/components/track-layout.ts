import type { AnimationPath } from "@/animation/types";
import type { TimelineTrack, TrackType } from "@/timeline";
import { useKeyframeLanesStore } from "@/timeline/keyframes/lanes-store";
import { type TrackHeightChoice, useTimelineStore } from "@/timeline/timeline-store";
import {
	KEYFRAME_LANE_HEIGHT_PX,
	TIMELINE_TRACK_GAP_PX,
	TIMELINE_TRACK_HEIGHTS_PX,
} from "./layout";
import { computeTrackExpansionHeight } from "./expanded-layout";

/** Video tracks by the main track's ⋯ → Track height (CapCut: Short / Default / Tall). */
const VIDEO_TRACK_HEIGHT_PX: Record<TrackHeightChoice, number> = { short: 48, default: 65, tall: 96 };

export interface TrackRowGeometry {
	readonly baseHeight: number;
	readonly expansionHeight: number;
	readonly height: number;
	readonly top: number;
	readonly bottom: number;
}

export interface TrackLayoutMetrics {
	/** Per-track geometry in original layout order (`rows.length === tracks.length`). */
	readonly rows: readonly TrackRowGeometry[];
	/**
	 * Prefix sum of row top offsets (`tops.length === tracks.length + 1`).
	 * `tops[i]` is the top of track `i`; `tops[tracks.length]` is the top where a
	 * new track appended after the last track would start.
	 */
	readonly tops: readonly number[];
	/** Total height of all tracks plus inter-row gaps (0 when empty). */
	readonly totalHeight: number;
	/** O(1) row top lookup for `trackIndex` in `[0, tracks.length]`. */
	getRowTop: (trackIndex: number) => number;
	/** O(log N) row hit-test matching `getTrackAtY` semantics. */
	findRowAtY: (
		y: number,
		verticalDragDirection?: "up" | "down" | null,
	) => { trackIndex: number; relativeY: number } | null;
	/** O(log N) query for rows overlapping `[startY, endY)`. */
	findVisibleRowRange: (startY: number, endY: number) => { startIndex: number; endIndex: number };
}

export function getTrackHeight({
	type,
	trackHeight,
}: {
	type: TrackType;
	trackHeight?: TrackHeightChoice;
}): number {
	if (type === "video") {
		const choice = trackHeight ?? useTimelineStore.getState().trackHeight;
		return VIDEO_TRACK_HEIGHT_PX[choice] ?? TIMELINE_TRACK_HEIGHTS_PX.video;
	}
	return TIMELINE_TRACK_HEIGHTS_PX[type];
}

/**
 * How much taller a row is because a clip on it has its keyframe lanes open. The rows really grow (the lanes are
 * drawn under the clip), so every hit-test that asks «which row is the pointer in» must count it — otherwise the
 * box-select and the drop land on the row above.
 */
export function getRowExpansionHeight(track: TimelineTrack): number {
	if (!("elements" in track)) return 0;
	return computeTrackExpansionHeight({
		track,
		expandedElementIds: useTimelineStore.getState().expandedElementIds,
	});
}

export function getExpandedTrackHeight({
	type,
	expandedLaneCount,
}: {
	type: TrackType;
	expandedLaneCount: number;
}): number {
	return (
		getTrackHeight({ type }) +
		expandedLaneCount * KEYFRAME_LANE_HEIGHT_PX
	);
}

type ExtraLanesMap = Record<string, AnimationPath[]>;

const trackLayoutCache = new WeakMap<
	ReadonlyArray<{ type: TrackType }>,
	WeakMap<
		ReadonlySet<string>,
		WeakMap<ExtraLanesMap, Map<TrackHeightChoice, TrackLayoutMetrics>>
	>
>();

function buildTrackLayoutMetrics({
	tracks,
	trackHeight,
	getExpansion,
}: {
	tracks: ReadonlyArray<{ type: TrackType }>;
	trackHeight: TrackHeightChoice;
	getExpansion: (trackIndex: number) => number;
}): TrackLayoutMetrics {
	const count = tracks.length;
	const rows: TrackRowGeometry[] = new Array(count);
	const tops: number[] = new Array(count + 1);
	let cumulativeTop = 0;

	for (let i = 0; i < count; i++) {
		const baseHeight = getTrackHeight({ type: tracks[i].type, trackHeight });
		const expansionHeight = getExpansion(i);
		const height = baseHeight + expansionHeight;
		const top = cumulativeTop;
		const bottom = top + height;
		rows[i] = { baseHeight, expansionHeight, height, top, bottom };
		tops[i] = top;
		cumulativeTop = bottom + TIMELINE_TRACK_GAP_PX;
	}

	tops[count] = cumulativeTop;
	const totalHeight = count === 0 ? 0 : cumulativeTop - TIMELINE_TRACK_GAP_PX;

	const getRowTop = (trackIndex: number): number => {
		if (trackIndex <= 0) return 0;
		if (trackIndex >= count) return tops[count];
		return tops[trackIndex];
	};

	const findRowAtY = (
		y: number,
		verticalDragDirection?: "up" | "down" | null,
	): { trackIndex: number; relativeY: number } | null => {
		if (count === 0 || y < 0 || y >= totalHeight) return null;

		let lo = 0;
		let hi = count - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >>> 1;
			if (tops[mid] <= y) lo = mid;
			else hi = mid - 1;
		}

		const row = rows[lo];
		if (y < row.bottom) {
			return { trackIndex: lo, relativeY: y - row.top };
		}

		if (lo < count - 1 && verticalDragDirection) {
			const isDraggingUp = verticalDragDirection === "up";
			return {
				trackIndex: isDraggingUp ? lo : lo + 1,
				relativeY: isDraggingUp ? row.height - 1 : 0,
			};
		}

		return null;
	};

	const findVisibleRowRange = (
		startY: number,
		endY: number,
	): { startIndex: number; endIndex: number } => {
		if (count === 0 || endY <= 0 || startY >= totalHeight || startY >= endY) {
			return { startIndex: 0, endIndex: 0 };
		}

		let lo = 0;
		let hi = count;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (rows[mid].bottom > startY) hi = mid;
			else lo = mid + 1;
		}
		const startIndex = lo;

		lo = startIndex;
		hi = count;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (rows[mid].top < endY) lo = mid + 1;
			else hi = mid;
		}
		const endIndex = lo;

		if (startIndex >= endIndex) return { startIndex: 0, endIndex: 0 };
		return { startIndex, endIndex };
	};

	return {
		rows,
		tops,
		totalHeight,
		getRowTop,
		findRowAtY,
		findVisibleRowRange,
	};
}

/**
 * Computes a single prefix table of track row heights and cumulative tops in original layout order.
 * Memoized by `(tracks, expandedElementIds, extraLanes, trackHeight)` when no custom `getExtraHeight` is passed,
 * so scroll, selection, and drag-move re-renders reuse geometry with zero recomputation.
 */
export function computeTrackLayout({
	tracks,
	expandedElementIds,
	trackHeight,
	extraLanes,
	getExtraHeight,
}: {
	tracks: readonly TimelineTrack[] | ReadonlyArray<{ type: TrackType }>;
	expandedElementIds?: ReadonlySet<string>;
	trackHeight?: TrackHeightChoice;
	extraLanes?: ExtraLanesMap;
	getExtraHeight?: (trackIndex: number) => number;
}): TrackLayoutMetrics {
	const resolvedTrackHeight = trackHeight ?? useTimelineStore.getState().trackHeight;

	if (getExtraHeight) {
		return buildTrackLayoutMetrics({
			tracks,
			trackHeight: resolvedTrackHeight,
			getExpansion: getExtraHeight,
		});
	}

	const resolvedExpandedIds =
		expandedElementIds ?? useTimelineStore.getState().expandedElementIds;
	const resolvedExtraLanes = extraLanes ?? useKeyframeLanesStore.getState().extra;

	let byExpanded = trackLayoutCache.get(tracks);
	if (!byExpanded) {
		byExpanded = new WeakMap();
		trackLayoutCache.set(tracks, byExpanded);
	}
	let byExtra = byExpanded.get(resolvedExpandedIds);
	if (!byExtra) {
		byExtra = new WeakMap();
		byExpanded.set(resolvedExpandedIds, byExtra);
	}
	let byHeight = byExtra.get(resolvedExtraLanes);
	if (!byHeight) {
		byHeight = new Map();
		byExtra.set(resolvedExtraLanes, byHeight);
	}

	const cached = byHeight.get(resolvedTrackHeight);
	if (cached) return cached;

	const hasExpanded = resolvedExpandedIds.size > 0;
	const metrics = buildTrackLayoutMetrics({
		tracks,
		trackHeight: resolvedTrackHeight,
		getExpansion: hasExpanded
			? (index) => {
					const track = tracks[index];
					if (!track || !("elements" in track)) return 0;
					return computeTrackExpansionHeight({
						track: track as TimelineTrack,
						expandedElementIds: resolvedExpandedIds,
						extraLanes: resolvedExtraLanes,
					});
				}
			: () => 0,
	});
	byHeight.set(resolvedTrackHeight, metrics);
	return metrics;
}

export function getCumulativeHeightBefore({
	tracks,
	trackIndex,
	getExtraHeight,
}: {
	tracks: ReadonlyArray<{ type: TrackType }>;
	trackIndex: number;
	getExtraHeight?: (trackIndex: number) => number;
}): number {
	const limit = Math.min(Math.max(trackIndex, 0), tracks.length);
	if (limit === 0) return 0;

	const trackHeight = useTimelineStore.getState().trackHeight;
	let sum = 0;
	for (let i = 0; i < limit; i++) {
		sum +=
			getTrackHeight({ type: tracks[i].type, trackHeight }) +
			(getExtraHeight?.(i) ?? 0) +
			TIMELINE_TRACK_GAP_PX;
	}
	return sum;
}

export function getTotalTracksHeight({
	tracks,
	getExtraHeight,
}: {
	tracks: ReadonlyArray<{ type: TrackType }>;
	getExtraHeight?: (trackIndex: number) => number;
}): number {
	const count = tracks.length;
	if (count === 0) return 0;

	const trackHeight = useTimelineStore.getState().trackHeight;
	let tracksHeight = 0;
	for (let i = 0; i < count; i++) {
		tracksHeight +=
			getTrackHeight({ type: tracks[i].type, trackHeight }) +
			(getExtraHeight?.(i) ?? 0);
	}
	return tracksHeight + (count - 1) * TIMELINE_TRACK_GAP_PX;
}
