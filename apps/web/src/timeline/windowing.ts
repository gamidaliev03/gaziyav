import type { TimelineElement, VideoTrack } from "@/timeline/types";
import { getTimelinePixelsPerSecond, timelineTimeToPixels } from "@/timeline/pixel-utils";
import type { TimelineRenderWindow } from "@/timeline/components/timeline-track";
import type { CutInfo } from "@/transitions/commands";
import type { TimelineTransition } from "@/transitions/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

const EMPTY_TRANSITIONS: readonly TimelineTransition[] = [];

function readTrackTransitions(track: VideoTrack): readonly TimelineTransition[] {
	return (
		(track as VideoTrack & { transitions?: readonly TimelineTransition[] })
			.transitions ?? EMPTY_TRANSITIONS
	);
}

/** Clips closer than this (ticks) count as touching (matches transitions/commands.ts). */
const ADJACENT_TOLERANCE = TICKS_PER_SECOND / 50;

/** Width of a plain "+" cut marker in CSS px (matches cut-markers.tsx). */
export const PLAIN_CUT_WIDTH_PX = 18;
/** Half visual radius of a beat dot (size-1.5 = 6 px + 1 px ring). */
export const BEAT_DOT_HALF_PX = 4;
/** Minimum pixel spacing between consecutive beats before dense batching kicks in on crowded clips. */
export const DENSE_BEAT_SPACING_PX = 4;
/** Above this many visible beats in a single clip, overlapping beats merge into runs. */
export const DENSE_BEAT_MIN_COUNT = 150;
/** Above this many visible cuts on a track, overlapping cuts merge into dense runs. */
export const DENSE_CUT_MIN_COUNT = 200;
/** Spacing below which crowded plain "+" cuts overlap visually and batch into a run. */
export const DENSE_PLAIN_CUT_SPACING_PX = PLAIN_CUT_WIDTH_PX;
/** Spacing below which crowded transition chips overlap visually and batch into a run. */
export const DENSE_TRANSITION_CUT_SPACING_PX = 6;

export interface TimelineTimeWindow {
	readonly startTicks: number;
	readonly endTicks: number;
	readonly pixelsPerSecond: number;
}

/** Converts a horizontal pixel render window into a timeline tick interval at the given zoom level. */
export function renderWindowToTimeRange({
	renderWindow,
	zoomLevel,
}: {
	renderWindow: TimelineRenderWindow | null;
	zoomLevel: number;
}): TimelineTimeWindow | null {
	if (!renderWindow) return null;
	const pixelsPerSecond = getTimelinePixelsPerSecond({ zoomLevel });
	if (!(pixelsPerSecond > 0)) return null;
	return {
		startTicks: (renderWindow.startPx / pixelsPerSecond) * TICKS_PER_SECOND,
		endTicks: (renderWindow.endPx / pixelsPerSecond) * TICKS_PER_SECOND,
		pixelsPerSecond,
	};
}

function isSpanInPixelWindow({
	startTime,
	duration,
	zoomLevel,
	renderWindow,
}: {
	startTime: number;
	duration: number;
	zoomLevel: number;
	renderWindow: TimelineRenderWindow | null;
}): boolean {
	if (!renderWindow) return true;
	const left = timelineTimeToPixels({ time: startTime, zoomLevel });
	if (left > renderWindow.endPx) return false;
	const width = timelineTimeToPixels({ time: duration, zoomLevel });
	return left + width >= renderWindow.startPx;
}

// ── Sorted element interval index ────────────────────────────────────────────

export interface TrackElementIndex {
	readonly sorted: readonly TimelineElement[];
	readonly prefixMaxEnd: Float64Array;
	getById: (id: string) => TimelineElement | undefined;
}

const elementIndexCache = new WeakMap<readonly TimelineElement[], TrackElementIndex>();

/** Builds (and WeakMap-caches) a sorted interval index with prefix max-end for O(log N + K) window queries. */
export function getTrackElementIndex(
	elements: readonly TimelineElement[],
): TrackElementIndex {
	const cached = elementIndexCache.get(elements);
	if (cached) return cached;

	let alreadySorted = true;
	for (let i = 1; i < elements.length; i++) {
		if (elements[i].startTime < elements[i - 1].startTime) {
			alreadySorted = false;
			break;
		}
	}

	const sorted = alreadySorted
		? elements
		: [...elements].sort((a, b) => a.startTime - b.startTime);

	const prefixMaxEnd = new Float64Array(sorted.length);
	let maxEnd = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < sorted.length; i++) {
		const end = sorted[i].startTime + sorted[i].duration;
		if (end > maxEnd) maxEnd = end;
		prefixMaxEnd[i] = maxEnd;
	}

	let byId: Map<string, TimelineElement> | null = null;
	const getById = (id: string): TimelineElement | undefined => {
		if (!byId) {
			byId = new Map();
			for (let i = 0; i < elements.length; i++) {
				byId.set(elements[i].id, elements[i]);
			}
		}
		return byId.get(id);
	};

	const index: TrackElementIndex = { sorted, prefixMaxEnd, getById };
	elementIndexCache.set(elements, index);
	return index;
}

/** First index in `[0, length)` where `sorted[i].startTime > target`. */
function upperBoundElementStart(
	sorted: readonly TimelineElement[],
	target: number,
): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (sorted[mid].startTime <= target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/** First index in `[0, rightEnd)` where `prefixMaxEnd[i] >= target`. */
function lowerBoundPrefixMaxEnd(
	prefixMaxEnd: Float64Array,
	rightEnd: number,
	target: number,
): number {
	let lo = 0;
	let hi = rightEnd;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (prefixMaxEnd[mid] < target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * Returns elements overlapping `renderWindow` in O(log N + K) time via binary search on the
 * sorted interval index, plus any dragged elements whose live position enters the window or
 * explicitly pinned offscreen IDs.
 */
export function queryElementsInWindow({
	elements,
	zoomLevel,
	renderWindow,
	draggedStartTimes,
	pinnedIds,
}: {
	elements: readonly TimelineElement[];
	zoomLevel: number;
	renderWindow: TimelineRenderWindow | null;
	/** Live dragged startTime overrides keyed by element ID. */
	draggedStartTimes?: ReadonlyMap<string, MediaTime>;
	/** Element IDs that must stay mounted even outside `renderWindow`. */
	pinnedIds?: ReadonlySet<string>;
}): TimelineElement[] {
	if (elements.length === 0) return [];
	if (!renderWindow) return elements.slice();

	const timeRange = renderWindowToTimeRange({ renderWindow, zoomLevel });
	if (!timeRange) return elements.slice();

	const index = getTrackElementIndex(elements);
	const { sorted, prefixMaxEnd } = index;

	// 1-tick tolerance avoids float-rounding boundary drops; exact pixel test filters below.
	const rightEnd = upperBoundElementStart(sorted, timeRange.endTicks + 1);
	const leftStart = lowerBoundPrefixMaxEnd(
		prefixMaxEnd,
		rightEnd,
		timeRange.startTicks - 1,
	);

	const result: TimelineElement[] = [];
	const seen =
		(draggedStartTimes && draggedStartTimes.size > 0) ||
		(pinnedIds && pinnedIds.size > 0)
			? new Set<string>()
			: null;

	for (let i = leftStart; i < rightEnd; i++) {
		const element = sorted[i];
		const dragStart = draggedStartTimes?.get(element.id);
		const isPinned = pinnedIds?.has(element.id) ?? false;
		if (
			!isPinned &&
			!isSpanInPixelWindow({
				startTime: dragStart ?? element.startTime,
				duration: element.duration,
				zoomLevel,
				renderWindow,
			})
		) {
			continue;
		}
		result.push(element);
		seen?.add(element.id);
	}

	if (draggedStartTimes && draggedStartTimes.size > 0) {
		for (const [id, dragStart] of draggedStartTimes) {
			if (seen?.has(id)) continue;
			const element = index.getById(id);
			if (!element) continue;
			const isPinned = pinnedIds?.has(id) ?? false;
			if (
				!isPinned &&
				!isSpanInPixelWindow({
					startTime: dragStart,
					duration: element.duration,
					zoomLevel,
					renderWindow,
				})
			) {
				continue;
			}
			result.push(element);
			seen?.add(id);
		}
	}

	if (pinnedIds && pinnedIds.size > 0) {
		for (const id of pinnedIds) {
			if (seen?.has(id)) continue;
			const element = index.getById(id);
			if (!element) continue;
			result.push(element);
			seen?.add(id);
		}
	}

	return result;
}

// ── Sorted beat dot windowing & dense batching ───────────────────────────────

export interface DenseBeatRun {
	readonly startBeat: number;
	readonly endBeat: number;
	readonly count: number;
}

export interface WindowedBeats {
	readonly dots: readonly number[];
	readonly runs: readonly DenseBeatRun[];
}

const EMPTY_NUMBERS: readonly number[] = [];
const EMPTY_BEAT_RUNS: readonly DenseBeatRun[] = [];
export const EMPTY_WINDOWED_BEATS: WindowedBeats = {
	dots: EMPTY_NUMBERS,
	runs: EMPTY_BEAT_RUNS,
};

const sortedBeatsCache = new WeakMap<readonly number[], readonly number[]>();

function getSortedUniqueBeats(beats: readonly number[]): readonly number[] {
	const cached = sortedBeatsCache.get(beats);
	if (cached) return cached;

	let strictlyAscending = true;
	for (let i = 1; i < beats.length; i++) {
		if (beats[i] <= beats[i - 1]) {
			strictlyAscending = false;
			break;
		}
	}

	if (strictlyAscending) {
		sortedBeatsCache.set(beats, beats);
		return beats;
	}

	const sorted = [...beats].sort((a, b) => a - b);
	const unique: number[] = [];
	for (let i = 0; i < sorted.length; i++) {
		if (i === 0 || sorted[i] !== sorted[i - 1]) unique.push(sorted[i]);
	}
	sortedBeatsCache.set(beats, unique);
	return unique;
}

function lowerBoundNumber(sorted: readonly number[], target: number): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (sorted[mid] < target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function upperBoundNumber(sorted: readonly number[], target: number): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (sorted[mid] <= target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * Queries beats inside `[0, duration]` that overlap `renderWindow` in O(log N + K) time,
 * and collapses heavily overlapping beats at zoomed-out scales into dense visual runs while
 * preserving exact first/last beat coordinates.
 */
export function queryWindowedBeats({
	beats,
	startTime,
	duration,
	zoomLevel,
	renderWindow,
}: {
	beats: readonly number[] | undefined;
	startTime: number;
	duration: number;
	zoomLevel: number;
	renderWindow: TimelineRenderWindow | null;
}): WindowedBeats {
	if (!beats || beats.length === 0 || duration <= 0) return EMPTY_WINDOWED_BEATS;

	const sorted = getSortedUniqueBeats(beats);
	const pps = zoomLevel > 0 ? getTimelinePixelsPerSecond({ zoomLevel }) : 0;

	let minBeat = 0;
	let maxBeat = duration;
	if (renderWindow && pps > 0) {
		const minTimelineTicks =
			((renderWindow.startPx - BEAT_DOT_HALF_PX) / pps) * TICKS_PER_SECOND;
		const maxTimelineTicks =
			((renderWindow.endPx + BEAT_DOT_HALF_PX) / pps) * TICKS_PER_SECOND;
		minBeat = Math.max(0, minTimelineTicks - startTime);
		maxBeat = Math.min(duration, maxTimelineTicks - startTime);
		if (minBeat > maxBeat) return EMPTY_WINDOWED_BEATS;
	}

	const lo = lowerBoundNumber(sorted, minBeat);
	const hi = upperBoundNumber(sorted, maxBeat);
	const visibleCount = hi - lo;
	if (visibleCount <= 0) return EMPTY_WINDOWED_BEATS;

	if (visibleCount <= DENSE_BEAT_MIN_COUNT || !(pps > 0)) {
		return {
			dots: sorted.slice(lo, hi),
			runs: EMPTY_BEAT_RUNS,
		};
	}

	const minSpacingTicks = (DENSE_BEAT_SPACING_PX / pps) * TICKS_PER_SECOND;
	const dots: number[] = [];
	const runs: DenseBeatRun[] = [];

	let i = lo;
	while (i < hi) {
		const runStart = i;
		let runEnd = i;
		while (
			runEnd + 1 < hi &&
			sorted[runEnd + 1] - sorted[runEnd] <= minSpacingTicks
		) {
			runEnd++;
		}
		if (runEnd === runStart) {
			dots.push(sorted[runStart]);
		} else {
			runs.push({
				startBeat: sorted[runStart],
				endBeat: sorted[runEnd],
				count: runEnd - runStart + 1,
			});
		}
		i = runEnd + 1;
	}

	return { dots, runs };
}

// ── Sorted cut index, windowing & dense batching ─────────────────────────────

export const cutPairKey = (cut: {
	fromElementId: string;
	toElementId: string;
}): string => `${cut.fromElementId}:${cut.toElementId}`;

export interface TrackCutIndex {
	readonly cuts: readonly CutInfo[];
	readonly maxTransitionHalfTicks: number;
	readonly byPairKey: ReadonlyMap<string, CutInfo>;
	readonly indexByPairKey: ReadonlyMap<string, number>;
	readonly byFromId: ReadonlyMap<string, CutInfo>;
	readonly byToId: ReadonlyMap<string, CutInfo>;
}

interface CachedTrackCutIndex {
	readonly elements: readonly TimelineElement[];
	readonly transitions: readonly TimelineTransition[];
	readonly locked: boolean;
	readonly index: TrackCutIndex;
}

const cutIndexCache = new WeakMap<VideoTrack, CachedTrackCutIndex>();

/**
 * Builds and caches the sorted cut index for a video track in O(N + T) time (using a Map for
 * O(1) transition attachment instead of O(N * T) scanning).
 */
export function getTrackCutIndex(track: VideoTrack): TrackCutIndex {
	const transitions = readTrackTransitions(track);
	const locked = Boolean(track.locked);
	const cached = cutIndexCache.get(track);
	if (
		cached &&
		cached.elements === track.elements &&
		cached.transitions === transitions &&
		cached.locked === locked
	) {
		return cached.index;
	}

	const { sorted: elements } = getTrackElementIndex(track.elements);
	const transitionByPair =
		transitions.length > 0 ? new Map<string, TimelineTransition>() : null;
	if (transitionByPair) {
		for (let i = 0; i < transitions.length; i++) {
			const transition = transitions[i];
			transitionByPair.set(
				`${transition.fromElementId}\0${transition.toElementId}`,
				transition,
			);
		}
	}

	const cuts: CutInfo[] = [];
	const byPairKey = new Map<string, CutInfo>();
	const indexByPairKey = new Map<string, number>();
	const byFromId = new Map<string, CutInfo>();
	const byToId = new Map<string, CutInfo>();
	let maxTransitionHalfTicks = 0;

	for (let i = 0; i + 1 < elements.length; i++) {
		const from = elements[i];
		const to = elements[i + 1];
		if (Math.abs(from.startTime + from.duration - to.startTime) > ADJACENT_TOLERANCE) {
			continue;
		}
		const transition =
			transitionByPair?.get(`${from.id}\0${to.id}`) ?? null;
		if (transition) {
			const half = transition.duration / 2;
			if (half > maxTransitionHalfTicks) maxTransitionHalfTicks = half;
		}
		const cut: CutInfo = {
			trackId: track.id,
			...(locked ? { locked: true } : {}),
			fromElementId: from.id,
			toElementId: to.id,
			time: to.startTime,
			from,
			to,
			transition,
		};
		const pairKey = cutPairKey(cut);
		indexByPairKey.set(pairKey, cuts.length);
		cuts.push(cut);
		byPairKey.set(pairKey, cut);
		byFromId.set(from.id, cut);
		byToId.set(to.id, cut);
	}

	const index: TrackCutIndex = {
		cuts,
		maxTransitionHalfTicks,
		byPairKey,
		indexByPairKey,
		byFromId,
		byToId,
	};
	cutIndexCache.set(track, {
		elements: track.elements,
		transitions,
		locked,
		index,
	});
	return index;
}

function lowerBoundCutTime(cuts: readonly CutInfo[], target: number): number {
	let lo = 0;
	let hi = cuts.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (cuts[mid].time < target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function upperBoundCutTime(cuts: readonly CutInfo[], target: number): number {
	let lo = 0;
	let hi = cuts.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (cuts[mid].time <= target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

export interface DenseCutRun {
	readonly leftPx: number;
	readonly rightPx: number;
	readonly count: number;
	readonly kind: "plain" | "transition";
}

export interface WindowedCuts {
	readonly cuts: readonly CutInfo[];
	readonly densePlainRuns: readonly DenseCutRun[];
	readonly denseTransitionRuns: readonly DenseCutRun[];
}

const EMPTY_CUTS: readonly CutInfo[] = [];
const EMPTY_CUT_RUNS: readonly DenseCutRun[] = [];
export const EMPTY_WINDOWED_CUTS: WindowedCuts = {
	cuts: EMPTY_CUTS,
	densePlainRuns: EMPTY_CUT_RUNS,
	denseTransitionRuns: EMPTY_CUT_RUNS,
};

function batchDenseCutGroup({
	group,
	pps,
	spacingPx,
	kind,
	pinnedKeys,
	mounted,
}: {
	group: readonly CutInfo[];
	pps: number;
	spacingPx: number;
	kind: "plain" | "transition";
	pinnedKeys: ReadonlySet<string> | null;
	mounted: CutInfo[];
}): DenseCutRun[] {
	if (group.length <= DENSE_CUT_MIN_COUNT || !(pps > 0)) {
		for (let i = 0; i < group.length; i++) mounted.push(group[i]);
		return [];
	}

	const spacingTicks = (spacingPx / pps) * TICKS_PER_SECOND;
	const plainHalfPx = PLAIN_CUT_WIDTH_PX / 2;
	const runs: DenseCutRun[] = [];

	let i = 0;
	while (i < group.length) {
		const runStart = i;
		let runEnd = i;
		while (
			runEnd + 1 < group.length &&
			group[runEnd + 1].time - group[runEnd].time <= spacingTicks
		) {
			runEnd++;
		}
		if (runEnd === runStart) {
			mounted.push(group[runStart]);
		} else {
			let leftPx = Number.POSITIVE_INFINITY;
			let rightPx = Number.NEGATIVE_INFINITY;
			for (let j = runStart; j <= runEnd; j++) {
				const cut = group[j];
				const cutPx = (cut.time / TICKS_PER_SECOND) * pps;
				const halfPx = cut.transition
					? Math.max(
							plainHalfPx,
							((cut.transition.duration / 2) / TICKS_PER_SECOND) * pps,
						)
					: plainHalfPx;
				if (cutPx - halfPx < leftPx) leftPx = cutPx - halfPx;
				if (cutPx + halfPx > rightPx) rightPx = cutPx + halfPx;
				if (pinnedKeys?.has(cutPairKey(cut))) {
					mounted.push(cut);
				}
			}
			runs.push({
				leftPx,
				rightPx,
				count: runEnd - runStart + 1,
				kind,
			});
		}
		i = runEnd + 1;
	}

	return runs;
}

/**
 * Queries cuts overlapping `renderWindow` (including boundary-crossing cuts and transitions)
 * in O(log N + K) time, pins active drag/selected/focused targets, and batches dense visual marks
 * when zoomed way out.
 */
export function queryWindowedCuts({
	index,
	zoomLevel,
	renderWindow,
	showAllPlain,
	pinnedKeys = null,
}: {
	index: TrackCutIndex;
	zoomLevel: number;
	renderWindow: TimelineRenderWindow | null;
	showAllPlain: boolean;
	pinnedKeys?: ReadonlySet<string> | null;
}): WindowedCuts {
	const { cuts } = index;
	if (cuts.length === 0) return EMPTY_WINDOWED_CUTS;

	const pps = zoomLevel > 0 ? getTimelinePixelsPerSecond({ zoomLevel }) : 0;
	const plainHalfPx = PLAIN_CUT_WIDTH_PX / 2;

	let rangeStart = 0;
	let rangeEnd = cuts.length;

	if (renderWindow && pps > 0) {
		const startTicks = (renderWindow.startPx / pps) * TICKS_PER_SECOND;
		const endTicks = (renderWindow.endPx / pps) * TICKS_PER_SECOND;
		const maxHalfTicks = Math.max(
			index.maxTransitionHalfTicks,
			((plainHalfPx + 1) / pps) * TICKS_PER_SECOND,
		);
		const lo = lowerBoundCutTime(cuts, startTicks - maxHalfTicks);
		const hi = upperBoundCutTime(cuts, endTicks + maxHalfTicks);
		// Include one immediate neighbor on each side to guarantee boundary-crossing cuts are checked.
		rangeStart = Math.max(0, lo - 1);
		rangeEnd = Math.min(cuts.length, hi + 1);
	}

	const visiblePlain: CutInfo[] = [];
	const visibleTransitions: CutInfo[] = [];

	for (let i = rangeStart; i < rangeEnd; i++) {
		const cut = cuts[i];
		const hasTransition = cut.transition !== null;
		const isPinned = pinnedKeys?.has(cutPairKey(cut)) ?? false;
		if (!showAllPlain && !hasTransition && !isPinned) continue;

		if (renderWindow && pps > 0) {
			const cutPx = (cut.time / TICKS_PER_SECOND) * pps;
			const halfPx = cut.transition
				? Math.max(
						plainHalfPx,
						((cut.transition.duration / 2) / TICKS_PER_SECOND) * pps,
					)
				: plainHalfPx;
			if (
				cutPx + halfPx < renderWindow.startPx - 1 ||
				cutPx - halfPx > renderWindow.endPx + 1
			) {
				continue;
			}
		}

		if (hasTransition) visibleTransitions.push(cut);
		else visiblePlain.push(cut);
	}

	const mounted: CutInfo[] = [];
	const denseTransitionRuns = batchDenseCutGroup({
		group: visibleTransitions,
		pps,
		spacingPx: DENSE_TRANSITION_CUT_SPACING_PX,
		kind: "transition",
		pinnedKeys,
		mounted,
	});
	const densePlainRuns = batchDenseCutGroup({
		group: visiblePlain,
		pps,
		spacingPx: DENSE_PLAIN_CUT_SPACING_PX,
		kind: "plain",
		pinnedKeys,
		mounted,
	});

	if (pinnedKeys && pinnedKeys.size > 0) {
		const mountedKeys = new Set<string>();
		for (let i = 0; i < mounted.length; i++) {
			mountedKeys.add(cutPairKey(mounted[i]));
		}
		for (const key of pinnedKeys) {
			if (mountedKeys.has(key)) continue;
			const cut = index.byPairKey.get(key);
			if (!cut) continue;
			mounted.push(cut);
			mountedKeys.add(key);
		}
	}

	return {
		cuts: mounted,
		densePlainRuns,
		denseTransitionRuns,
	};
}

/**
 * O(log N) binary search for the plain cut under `xPx` (replaces linear scan in HoverCutMarker).
 * Keeps full temporal precision regardless of dense visual batching.
 */
export function findHoveredCutInIndex({
	index,
	xPx,
	zoomLevel,
	reachPx,
	narrowClipPx,
}: {
	index: TrackCutIndex;
	xPx: number;
	zoomLevel: number;
	reachPx: number;
	narrowClipPx: number;
}): CutInfo | null {
	const { cuts } = index;
	if (cuts.length === 0) return null;
	const pps = getTimelinePixelsPerSecond({ zoomLevel });
	if (!(pps > 0)) return null;

	const minTime = ((xPx - reachPx) / pps) * TICKS_PER_SECOND;
	const startIdx = lowerBoundCutTime(cuts, minTime - 1);

	for (let i = startIdx; i < cuts.length; i++) {
		const cut = cuts[i];
		if (cut.transition) continue;
		const dx = xPx - (cut.time / TICKS_PER_SECOND) * pps;
		if (dx < -reachPx) break;
		if (dx <= reachPx) {
			if ((Math.min(cut.from.duration, cut.to.duration) / TICKS_PER_SECOND) * pps < narrowClipPx) {
				continue;
			}
			return cut;
		}
	}

	return null;
}
