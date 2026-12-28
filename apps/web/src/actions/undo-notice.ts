import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { t } from "@/i18n";

/** A delayed toast undoes its own edit only. Command-Z remains unrestricted. */
export function undoThisStep(editor: EditorCore): () => void {
	const revision = editor.command.getRevision();
	const session = editor.project.getSessionRevision();
	return () => {
		if (
			editor.project.getSessionRevision() !== session ||
			editor.command.getRevision() !== revision
		) {
			toast.info(t("Edit history changed. Nothing was undone."), { id: "stale-undo" });
			return;
		}
		editor.command.undo();
	};
}
