import { EditorCore } from "@/core";

/** A font choice belongs to the clips/mask whose Inspector row offered it.
 * Project copies can preserve track/element IDs, so IDs alone are not ownership. */
export function captureFontChoiceOwner(maskId?: string): () => boolean {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const session = editor.project.getSessionRevision();
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const refs = editor.selection.getSelectedElements().map(ref => ({ ...ref }));

	return () => {
		if (!projectId || !sceneId || refs.length === 0 || EditorCore.getInstance() !== editor) return false;
		if (editor.project.getSessionRevision() !== session ||
			editor.project.getActiveOrNull()?.metadata.id !== projectId ||
			editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return false;

		const selection = editor.selection.getSelectedElements();
		if (selection.length !== refs.length ||
			!refs.every((ref, index) => ref.trackId === selection[index].trackId && ref.elementId === selection[index].elementId)) return false;

		const targets = editor.timeline.getElementsWithTracks({ elements: refs });
		if (targets.length !== refs.length) return false;
		return maskId === undefined || targets.some(({ element }) =>
			"masks" in element && element.masks?.some(mask => mask.id === maskId && mask.type === "text"),
		);
	};
}
