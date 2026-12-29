import { toast } from "sonner";
import { t as translate } from "@/i18n";
import type { EditorCore } from "@/core";
import { undoThisStep } from "./undo-notice";
import { BULK_DELETE_NOTICE_MIN, deleteLiveSelection } from "./delete-selection";
import { findCut, removeTransition, useSelectedCut } from "@/transitions/commands";

function notifyBulkDelete({ editor, count, linked = 0 }: { editor: EditorCore; count: number; linked?: number }) {
	// Linkage took sound, captions or layers along: said, with Undo (it went silently before — check-edit).
	if (count < BULK_DELETE_NOTICE_MIN && linked === 0) return;
	const message = linked > 0
		? count === 1
			? translate("Deleted the clip and {m} linked (sound, captions, layers)", { m: linked })
			: translate("Deleted {n} clips and {m} linked (sound, captions, layers)", { n: count, m: linked })
		: translate("Deleted {n} clips", { n: count });
	toast(message, {
		id: "bulk-delete",
		action: { label: translate("Undo"), onClick: undoThisStep(editor) },
	});
}

/** Every clip on the open timeline: how many a step took with it beyond the selection. */
function countClips(editor: EditorCore): number {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return 0;
	return [...tracks.overlay, tracks.main, ...tracks.audio].reduce((n, track) => n + track.elements.length, 0);
}

/** Menu, keyboard and command palette use the same deletion receipt. Ripple is a
 * clip-removal policy, never permission to delete the owner of selected keys, mask
 * points or a transition. Read the specific selection live before deleting any clips.
 * Returns the number of clips removed (zero for a key/point/transition edit). */
export function deleteSelectionWithNotice(editor: EditorCore, ripple = false): number {
	const kind = editor.selection.getActiveSelectionKind();
	if (kind === "keyframes") {
		const keyframes = editor.selection.getSelectedKeyframes();
		if (keyframes.length) {
			editor.timeline.removeKeyframes({ keyframes });
			if (editor.command.getLastCommitStatus() === "committed") editor.selection.clearKeyframeSelection();
		}
		return 0;
	}
	if (kind === "mask-points") {
		const selection = editor.selection.getSelectedMaskPointSelection();
		if (selection) editor.timeline.deleteFreeformPathMaskPoints(selection);
		return 0;
	}
	// Final Cut binds ordinary Delete to ripple-delete. A clicked transition is a specific
	// selection, not an invitation to ripple its neighboring clips (or join a plain cut).
	if (ripple && kind === null) {
		const cut = useSelectedCut.getState().cut;
		const info = cut ? findCut(cut, editor.scenes.getActiveSceneOrNull()?.tracks ?? null) : null;
		if (cut && info?.transition) {
			if (info.locked) {
				toast.info(translate("The track is locked: unlock it to edit its clips"));
				return 0;
			}
			removeTransition(cut);
			if (editor.command.getLastCommitStatus() === "committed") useSelectedCut.getState().setCut(null);
			return 0;
		}
	}
	const before = countClips(editor);
	const count = deleteLiveSelection({ editor, ripple });
	if (count > 0) notifyBulkDelete({ editor, count, linked: Math.max(0, before - countClips(editor) - count) });
	return count;
}
