import type { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline/types";
import { expandToGroups } from "@/timeline/groups";

/** One immutable menu invocation, independent of later right-clicks and selection changes. */
export type ClipMenuTarget = {
	clip: ElementRef;
	elements: ElementRef[];
	projectId: string;
	sceneId: string;
	clickFraction: number;
};

const sameRef = (a: ElementRef, b: ElementRef) =>
	a.trackId === b.trackId && a.elementId === b.elementId;

export function captureClipMenuTarget(editor: EditorCore, clip: ElementRef, clickFraction: number): ClipMenuTarget | null {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!projectId || !scene || !editor.timeline.getTrackById({ trackId: clip.trackId })?.elements.some(e => e.id === clip.elementId)) return null;
	const selected = editor.selection.getSelectedElements();
	const elements = selected.some(ref => sameRef(ref, clip))
		? selected
		: expandToGroups({ tracks: scene.tracks, elements: [clip] });
	return { clip: { ...clip }, elements: elements.map(ref => ({ ...ref })), projectId, sceneId: scene.id, clickFraction };
}

/** Do not redirect a stale menu to another sequence or to a different selection. */
export function isClipMenuTargetCurrent(editor: EditorCore, target: ClipMenuTarget): boolean {
	if (editor.project.getActiveOrNull()?.metadata.id !== target.projectId || editor.scenes.getActiveSceneOrNull()?.id !== target.sceneId) return false;
	// getElementsWithTracks resolves exact track+clip pairs, preserving their order and omitting missing refs.
	return editor.timeline.getElementsWithTracks({ elements: target.elements }).length === target.elements.length;
}

/** Select the exact addressed clips, including switching out of keyframe/mask-point mode. */
export function selectMenuClip(editor: EditorCore, target: ClipMenuTarget): boolean {
	if (!isClipMenuTargetCurrent(editor, target)) return false;
	const selection = editor.selection;
	const current = selection.getSelectedElements();
	const same = current.length === target.elements.length && current.every((ref, i) => sameRef(ref, target.elements[i]));
	if (!same || selection.getActiveSelectionKind() !== "elements") {
		selection.setSelectedElements({
			elements: target.elements.map(ref => ({ ...ref })),
			anchor: same ? selection.getSelectionAnchor() : null,
		});
	}
	return true;
}
