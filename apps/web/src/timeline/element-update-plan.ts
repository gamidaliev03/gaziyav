import type { FrameRate } from "opencut-wasm";
import { endOnFrame } from "./frame-grid";
import { fitGrownClips } from "./retime-room";
import { findTrackInSceneTracks, updateElementInSceneTracks } from "./track-element-update";
import type { SceneTracks, TimelineElement } from "./types";
import { applyElementUpdate } from "./update-pipeline";

export type ElementUpdate = {
	trackId: string;
	elementId: string;
	patch: Partial<TimelineElement>;
};

/** The element changes both the live Speed controls and the actual command need, starting from committed tracks. */
export function planElementUpdates({
	before,
	updates,
	fps,
	magnetic,
}: {
	before: SceneTracks;
	updates: readonly ElementUpdate[];
	fps?: FrameRate;
	magnetic: boolean;
}): SceneTracks {
	let tracks = before;
	const retimed = new Set<string>();
	for (const { trackId, elementId, patch } of updates) {
		const track = findTrackInSceneTracks({ tracks, trackId });
		const element = track?.elements.find((candidate) => candidate.id === elementId);
		if (!element) continue;
		const updated = applyElementUpdate({ element, patch, context: { tracks, trackId } });
		if ("retime" in patch) retimed.add(elementId);
		const next = fps && "retime" in patch ? endOnFrame(updated, fps) : updated;
		tracks = updateElementInSceneTracks({ tracks, trackId, elementId, update: () => next });
	}

	// The magnet will pack the main track. On the others, a slower clip fits the space before its neighbour.
	return fps && retimed.size > 0 ? fitGrownClips({ before, after: tracks, magnetic, fps, only: retimed }) : tracks;
}
