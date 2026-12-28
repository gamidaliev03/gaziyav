import type { GroupResizeUpdate } from "./types";
import { isRetimableElement, type SceneTracks, type TimelineElement } from "@/timeline";
import { applyElementUpdate, prepareMainStartBounds } from "@/timeline/update-pipeline";
import { findElementOnTrack } from "@/timeline/element-index";

/** The exact clip-local fields shown while a group trim is in the hand. */
export function buildTrimPreviewUpdates(tracks: SceneTracks, updates: readonly GroupResizeUpdate[]) {
	// Each preview is against the same committed row. A single clip needs the usual scan; a group of
	// hundreds no longer scans the row once per member, for every mousemove.
	const mainStartBounds = updates.length > 1 && updates.some((update) => update.trackId === tracks.main.id)
		? prepareMainStartBounds(tracks.main.elements)
		: undefined;
	return updates.map(({ trackId, elementId, patch }) => {
		const element = findElementOnTrack({ tracks, trackId, elementId })?.element;
		// Reuse the exact update-pipeline result (keyframes, beats, fades, and sliced speed-ramp
		// retime curves) so live preview matches commit, audio, marks, and export (EDIT-05).
		const applied = element
			? applyElementUpdate({ element, patch: patch as Partial<TimelineElement>, context: { tracks, trackId, mainStartBounds } })
			: undefined;
		// When the trim limits an existing sound fade, show/hear the limited value immediately,
		// rather than jumping only on release. Send both values on every preview of this gesture:
		// the preview overlay merges values, so a drag back to the old length restores both fades.
		// Never write unrelated params or add a params overlay to clips with no fade.
		const hasFade = element && (typeof element.params.fadeIn === "number" && element.params.fadeIn !== 0
			|| typeof element.params.fadeOut === "number" && element.params.fadeOut !== 0);
		const previewUpdates: Partial<TimelineElement> = applied
			? {
					...patch,
					trimStart: applied.trimStart,
					trimEnd: applied.trimEnd,
					startTime: applied.startTime,
					duration: applied.duration,
					animations: applied.animations,
					...("beats" in applied ? { beats: applied.beats } : {}),
					...(hasFade ? {
						params: {
							fadeIn: typeof applied.params.fadeIn === "number" ? applied.params.fadeIn : 0,
							fadeOut: typeof applied.params.fadeOut === "number" ? applied.params.fadeOut : 0,
						},
					} : {}),
					...(isRetimableElement(applied) && "retime" in patch ? { retime: applied.retime } : {}),
				}
			: (patch as Partial<TimelineElement>);
		return { trackId, elementId, updates: previewUpdates };
	});
}
