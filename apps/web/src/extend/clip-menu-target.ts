import type { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline/types";
import { expandToGroups } from "@/timeline/groups";
import { lastFrameMediaTime, mediaTime, roundFrameTicks } from "@/wasm";

/** One immutable menu invocation, independent of later right-clicks and selection changes. */
export type ClipMenuTarget = {
	clip: ElementRef;
	elements: ElementRef[];
	projectId: string;
	sceneId: string;
	sessionRevision: number;
	activationRevision: number;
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
	return {
		clip: { ...clip }, elements: elements.map(ref => ({ ...ref })),
		projectId, sceneId: scene.id, sessionRevision: editor.project.getSessionRevision(),
		activationRevision: editor.scenes.getActivationRevision(), clickFraction,
	};
}

/** Do not redirect a stale menu to another sequence or to a different selection. */
export function isClipMenuTargetCurrent(editor: EditorCore, target: ClipMenuTarget): boolean {
	if (
		editor.project.getActiveOrNull()?.metadata.id !== target.projectId ||
		editor.project.getSessionRevision() !== target.sessionRevision ||
		editor.scenes.getActiveSceneOrNull()?.id !== target.sceneId ||
		editor.scenes.getActivationRevision() !== target.activationRevision
	) return false;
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

/** Preview the overwrite addressed by the clip's own context menu, not another clip
 * under an unrelated playhead. Like the body Split action, keep the user's playhead
 * position when it is already inside this clip; otherwise use the clicked frame. */
export function previewClipMenuOverwrite(editor: EditorCore, target: ClipMenuTarget, replaceRange: boolean) {
	if (!isClipMenuTargetCurrent(editor, target)) return [];
	const element = editor.timeline.getTrackById({ trackId: target.clip.trackId })?.elements.find(e => e.id === target.clip.elementId);
	if (!element || element.duration <= 0) return [];
	const start = element.startTime;
	const end = start + element.duration;
	const now = editor.playback.getCurrentTime();
	let time = now;
	if (now < start || now >= end) {
		const fraction = Number.isFinite(target.clickFraction) ? Math.max(0, Math.min(1, target.clickFraction)) : .5;
		const clicked = Math.round(start + element.duration * fraction);
		const fps = editor.project.getActiveOrNull()?.settings.fps;
		const frame = fps ? roundFrameTicks({ ticks: clicked, fps }) : clicked;
		const last = fps ? lastFrameMediaTime({ duration: mediaTime({ ticks: end }), fps }) : end - 1;
		// Near the right edge, rounding must never move the target into the next clip.
		time = mediaTime({ ticks: Math.max(start, Math.min(end - 1, last, frame)) });
	}
	return editor.clipboard.previewOverwrite({ targetTrackId: target.clip.trackId, time, replaceRange, notifyLocked: true });
}
