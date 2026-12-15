import type { EditorCore } from "@/core";

export function resultScope(editor: EditorCore) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	return project && scene ? JSON.stringify([project.metadata.id, scene.id, editor.project.getSessionRevision(), editor.media.getSessionToken()]) : null;
}
