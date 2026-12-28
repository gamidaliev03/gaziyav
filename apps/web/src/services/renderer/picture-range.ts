import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { findCut, effectiveHalf, getTrackTransitions } from "@/transitions/scene";
import { layerTransitionMode, layerTransitionWindow, sideExtension, tracksBelowLayer } from "@/transitions/layer";
import { getTransitionDefinition } from "@/transitions/definitions";

export type PictureRange = { start: number; end: number };
const overlaps = (start: number, end: number, range: PictureRange): boolean =>
	end > start && start < range.end && end > range.start;
const visible = (el: TimelineElement) => !("hidden" in el && el.hidden) && el.duration > 0;

/**
 * The original clips whose pictures may be needed during a range export. This is ONLY for resource
 * preparation/preflight, not the render graph: keep that graph uncut so keyframes, transitions, handles,
 * fades, compound ownership, and temporal effects still evaluate in their original timeline.
 */
export function pictureRangeDependencies(tracks: SceneTracks, range: PictureRange): SceneTracks {
	const used = new Map<string, Set<string>>();
	const all = [tracks.main, ...tracks.overlay];
	const add = (track: TimelineTrack, element: TimelineElement) => {
		if (!visible(element)) return;
		let ids = used.get(track.id);
		if (!ids) used.set(track.id, ids = new Set());
		ids.add(element.id);
	};
	for (const track of all) {
		if ("hidden" in track && track.hidden) continue;
		for (const element of track.elements) {
			if (!visible(element)) continue;
			if (overlaps(element.startTime, element.startTime + element.duration, range)) add(track, element);
		}
		// An outgoing or incoming clip can be on screen through a handle even when its own
		// authored bounds lie outside the marked interval. Validate both before rendering.
		for (const transition of getTrackTransitions(track)) {
			if (transition.enabled === false) continue;
			const found = findCut({ track, transition });
			if (!found) continue;
			const { from, to, cut } = found;
			const half = effectiveHalf(transition, from, to);
			if (!overlaps(cut - half, cut + half, range)) continue;
			add(track, from);
			add(track, to);
		}
	}
	for (const track of tracks.overlay) {
		if ("hidden" in track && track.hidden) continue;
		const below = tracksBelowLayer(tracks, track.id);
		for (const element of track.elements) {
			if (element.type !== "effect" || !visible(element) || !element.transition ||
				element.transition.enabled === false || !getTransitionDefinition(element.transition.type) ||
				layerTransitionMode(element.transition.type) !== "pair") continue;
			const window = layerTransitionWindow({ layer: element, tracksBelow: below });
			if (window.cut === null || !overlaps(window.start, window.end, range)) continue;
			const inside = { start: Math.max(window.start, range.start), end: Math.min(window.end, range.end) };
			// Match the renderer: pair transitions continue the composite on each side of the cut
			// (including other lower tracks and generated layer clips), not only the selected clip.
			for (const lower of below) {
				for (const candidate of lower.elements) {
					for (const side of ["A", "B"] as const) {
						const extension = sideExtension({ element: candidate, window, side });
						if (extension && overlaps(candidate.startTime - extension.before, candidate.startTime + candidate.duration + extension.after, inside)) {
							add(lower, candidate);
						}
					}
				}
			}
		}
	}
	const pick = <T extends TimelineTrack>(track: T): T => ({
		...track,
		elements: track.elements.filter(element => used.get(track.id)?.has(element.id)),
	}) as T;
	return { ...tracks, main: pick(tracks.main), overlay: tracks.overlay.map(pick), audio: [] };
}
