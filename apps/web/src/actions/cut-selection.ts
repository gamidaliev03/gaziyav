import type { EditorCore } from "@/core";
import { deleteLiveSelection, liveSelectedElements } from "./delete-selection";
import { rememberAttributes } from "./attributes-clipboard";

/** The timeline action, shared by keyboard/native/menu routes. */
export function cutSelectedClips(editor: EditorCore): boolean {
	// This is a clip-only command. An unsupported specific selection must not
	// fall back to cutting its retained owning clip and linked elements.
	if (editor.selection.getActiveSelectionKind() !== "elements") return false;
	const live = liveSelectedElements(editor);
	if (live.length === 0) return false;
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return false;
	const session = editor.project.getSessionRevision();
	const finish = editor.clipboard.prepareCut(scene.tracks, live);
	if (!finish) return false;
	const [first] = editor.timeline.getElementsWithTracks({ elements: live });
	if (deleteLiveSelection({ editor }) === 0) return false;
	const after = editor.scenes.getActiveSceneOrNull();
	if (!after || after.id !== scene.id || editor.project.getSessionRevision() !== session) return false;
	const committed = finish(after.tracks);
	if (committed && first) rememberAttributes(first.element);
	return committed;
}
