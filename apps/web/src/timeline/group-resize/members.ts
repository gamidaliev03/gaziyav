// The members of a resize with their bounds: every other clip of the track bounds the dragged edge (the mouse trim,
// the keyboard trim and a slower speed all fit by these — timeline/retime-room.ts). Pure.
import { isRetimableElement, type SceneTracks } from "@/timeline";
import type { ElementRef, TimelineElement, TimelineTrack } from "@/timeline/types";
import { addMediaTime, type MediaTime } from "@/wasm";
import type { GroupResizeMember } from "./types";

type Bounds = Pick<GroupResizeMember, "leftNeighborBound" | "rightNeighborBound">;
interface Interval {
	id: string;
	start: MediaTime;
	end: MediaTime;
	element: TimelineElement;
}
interface RowIndex {
	byId: Map<string, Interval>;
	starts: Interval[];
	ends: Interval[];
}

function indexRow(track: TimelineTrack): RowIndex {
	const intervals = track.elements.map((element): Interval => ({
		id: element.id, start: element.startTime,
		end: addMediaTime({ a: element.startTime, b: element.duration }), element,
	}));
	const byId = new Map<string, Interval>();
	for (const clip of intervals) if (!byId.has(clip.id)) byId.set(clip.id, clip);
	return {
		byId,
		starts: [...intervals].sort((a, b) => a.start - b.start),
		ends: intervals.sort((a, b) => a.end - b.end),
	};
}

function boundsInIndex(index: RowIndex, clip: Interval): Bounds {
	// Greatest end <= this start; smallest start >= this end. On an overlapping row the nearest *eligible* edge
	// may be several clips away. Binary-search the sorted edges, not the ordering of the original row.
	let lo = 0, hi = index.ends.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (index.ends[mid].end <= clip.start) lo = mid + 1;
		else hi = mid;
	}
	let left = lo - 1;
	// Exclude the same id exactly as the original scan (also zero duration or duplicate IDs in old projects).
	while (left >= 0 && index.ends[left].id === clip.id) left--;
	const leftNeighborBound = left >= 0 ? index.ends[left].end : null;

	lo = 0; hi = index.starts.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (index.starts[mid].start < clip.end) lo = mid + 1;
		else hi = mid;
	}
	while (lo < index.starts.length && index.starts[lo].id === clip.id) lo++;
	return { leftNeighborBound, rightNeighborBound: index.starts[lo]?.start ?? null };
}

/** One trim on a long row needs no sorted index. */
function boundsByScan(track: TimelineTrack, element: TimelineElement): Bounds {
	const start = element.startTime;
	const end = addMediaTime({ a: start, b: element.duration });
	let leftNeighborBound: MediaTime | null = null;
	let rightNeighborBound: MediaTime | null = null;
	for (const candidate of track.elements) {
		if (candidate.id === element.id) continue;
		const a = candidate.startTime;
		const b = addMediaTime({ a, b: candidate.duration });
		if (b <= start && (leftNeighborBound === null || b > leftNeighborBound)) leftNeighborBound = b;
		if (a >= end && (rightNeighborBound === null || a < rightNeighborBound)) rightNeighborBound = a;
	}
	return { leftNeighborBound, rightNeighborBound };
}

export function buildResizeMembers({
	tracks,
	selectedElements,
}: {
	tracks: SceneTracks;
	selectedElements: ElementRef[];
}): GroupResizeMember[] {
	const trackMap = new Map(
		[...tracks.overlay, tracks.main, ...tracks.audio].map((track) => [track.id, track]),
	);
	const lookupCounts = new Map<string, number>();
	for (const ref of selectedElements) lookupCounts.set(ref.trackId, (lookupCounts.get(ref.trackId) ?? 0) + 1);
	const indexes = new Map<string, RowIndex>();

	return selectedElements.flatMap(({ trackId, elementId }) => {
		const track = trackMap.get(trackId);
		if (!track) return [];
		let element: TimelineElement | undefined;
		let bounds: Bounds;
		if ((lookupCounts.get(trackId) ?? 0) > 1) {
			// Group trim used to rescan the entire row for each selected member. Index a row once for the gesture.
			let index = indexes.get(trackId);
			if (!index) {
				index = indexRow(track);
				indexes.set(trackId, index);
			}
			const interval = index.byId.get(elementId);
			if (!interval) return [];
			element = interval.element;
			bounds = boundsInIndex(index, interval);
		} else {
			element = track.elements.find((el) => el.id === elementId);
			if (!element) return [];
			bounds = boundsByScan(track, element);
		}
		// Selected neighbours bound the edge too: group trim only moves edges, so those neighbours' starts stay put.
		return [{
			trackId,
			elementId,
			startTime: element.startTime,
			duration: element.duration,
			trimStart: element.trimStart,
			trimEnd: element.trimEnd,
			sourceDuration: element.sourceDuration,
			retime: isRetimableElement(element) ? element.retime : undefined,
			beats: element.beats,
			...bounds,
		}];
	});
}
