import type { EditorCore } from "@/core";
import { isMaskableElement } from "@/timeline/element-utils";
import { buildSelectionActions } from "@/timeline/hooks/element/use-element-selection";
import { selectAllKeyframesStep } from "./keyframe-scope";

/** Cmd+A for the timeline selection (panel/text focus routing belongs to the caller). */
export function selectAllTimelineSelection(editor: EditorCore): void {
	// A mask vertex is a specific selection just like a keyframe. Never let Cmd+A
	// turn it into a selection of every clip (the next Delete would remove the edit).
	if (editor.selection.getActiveSelectionKind() === "mask-points") {
		const selection = editor.selection.getSelectedMaskPointSelection();
		if (!selection) return;
		const found = editor.timeline.getElementsWithTracks({ elements: [selection] })[0];
		if (!found || found.track.locked || !isMaskableElement(found.element)) return;
		const mask = found.element.masks?.find((item) => item.id === selection.maskId);
		if (mask?.type !== "freeform" || !Array.isArray(mask.params.path)) return;
		const pointIds = [...new Set(mask.params.path.flatMap(point => typeof point?.id === "string" ? [point.id] : []))];
		// Stale picks (an edit removed a mask/point) consume this operation rather
		// than widening it. Repeating Cmd+A on a valid pick stays within that path.
		const liveIds = new Set(pointIds);
		if (selection.pointIds.some(id => liveIds.has(id))) {
			editor.selection.setSelectedMaskPoints({ selection: { ...selection, pointIds } });
		}
		return;
	}
	// Keys selected: ⌘A selects keys — the parameter's, then (again) the clip's — not every clip.
	const selectedKeys = editor.selection.getSelectedKeyframes();
	if (selectedKeys.length > 0) {
		const owners = [...new Map(selectedKeys.map((ref) => [ref.elementId, { trackId: ref.trackId, elementId: ref.elementId }])).values()];
		const clips = editor.timeline
			.getElementsWithTracks({ elements: owners })
			.map(({ track, element }) => ({ trackId: track.id, element }));
		const keyframes = selectAllKeyframesStep({ clips, selected: selectedKeys });
		if (keyframes) {
			editor.selection.setSelectedKeyframes({ keyframes });
			return;
		}
	}
	const scene = editor.scenes.getActiveScene();
	const allElements = [
		...scene.tracks.overlay,
		scene.tracks.main,
		...scene.tracks.audio,
	].flatMap((track) =>
		track.elements.map((element) => ({
			trackId: track.id,
			elementId: element.id,
		})),
	);
	buildSelectionActions(editor).setElementSelection({ elements: allElements });
}
