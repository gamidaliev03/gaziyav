import { EditorCore } from "@/core";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { registerCanceller } from "@/editor/cancel-interaction";
import type { SceneTracks } from "@/timeline";

/** One gesture, bound to one project/scene and the committed tracks at its start. */
export interface TransitionEdit {
	readonly editor: EditorCore;
	readonly sceneId: string;
	readonly revision: number;
	readonly before: SceneTracks;
	draft: SceneTracks | null;
	closed: boolean;
	unregister: () => void;
}

export function beginTransitionEdit(): TransitionEdit | null {
	const editor = EditorCore.getInstance();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return null;
	const edit: TransitionEdit = {
		editor, sceneId: scene.id, revision: editor.project.getSessionRevision(),
		before: scene.tracks, draft: null, closed: false, unregister: () => {},
	};
	edit.unregister = registerCanceller({ fn: () => cancelTransitionEdit(edit) });
	return edit;
}

function current(edit: TransitionEdit): boolean {
	const scene = edit.editor.scenes.getActiveSceneOrNull();
	return !edit.closed && EditorCore.getInstance() === edit.editor &&
		edit.revision === edit.editor.project.getSessionRevision() &&
		scene?.id === edit.sceneId && scene.tracks === edit.before;
}

export function cancelTransitionEdit(edit: TransitionEdit | null): void {
	if (!edit || edit.closed) return;
	edit.closed = true;
	edit.unregister();
	const timeline = edit.editor.timeline;
	if (edit.draft && timeline.getPreviewTrackLayout() === edit.draft) timeline.discardPreview();
}

export function previewTransitionEdit(
	edit: TransitionEdit | null,
	read: (tracks: SceneTracks) => unknown,
	update: (tracks: SceneTracks) => SceneTracks,
): void {
	if (!edit || !current(edit)) return;
	const timeline = edit.editor.timeline;
	// A different interaction may have taken over the preview, or the user cancelled it.
	if (edit.draft ? timeline.getPreviewTrackLayout() !== edit.draft : timeline.isPreviewActive()) return;
	const source = edit.draft ?? edit.before;
	const next = update(source);
	if (next === source) return;
	// Compare only the edited transition, not the potentially huge project. Returning to the initial
	// setting keeps no empty history step.
	const draft = JSON.stringify(read(edit.before)) === JSON.stringify(read(next)) ? edit.before : next;
	edit.draft = draft;
	timeline.previewTrackLayout({ before: edit.before, tracks: draft });
}

export function commitTransitionEdit(edit: TransitionEdit | null): void {
	if (!edit || edit.closed) return;
	const draft = edit.draft;
	const commit = current(edit) && draft && edit.editor.timeline.getPreviewTrackLayout() === draft && draft !== edit.before;
	cancelTransitionEdit(edit);
	if (commit && draft) edit.editor.command.execute({
		command: new TracksSnapshotCommand({ before: edit.before, after: draft, sceneId: edit.sceneId }),
	});
}
