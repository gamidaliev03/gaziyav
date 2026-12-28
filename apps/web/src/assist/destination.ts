import { EditorCore } from "@/core";
import { t } from "@/i18n";
import { type ResolvedClip, resolveClip } from "./target";

/** Bind a background edit to the project/scene where it started. Never write to the currently
 * displayed timeline just because the analysis finished there. Selection may freely change. */
export function bindAssistDestination(editor: EditorCore) {
	const session = editor.project.getSessionRevision();
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	return (...clips: ResolvedClip[]) => {
		if (EditorCore.getInstance() !== editor || editor.project.getSessionRevision() !== session ||
			!sceneId || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
			throw new Error(t("The project or timeline changed. Nothing was applied."));
		}
		for (const clip of clips) {
			const live = resolveClip(editor, { trackId: clip.trackId, elementId: clip.element.id });
			if (!live || live.element !== clip.element || live.asset?.file !== clip.asset?.file) {
				throw new Error(t("The source clip changed. Run the action again."));
			}
		}
	};
}
