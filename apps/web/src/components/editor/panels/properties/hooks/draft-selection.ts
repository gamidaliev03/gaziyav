import type { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline/types";

type DraftSelection = Pick<EditorCore["selection"], "getSelectedElements" | "subscribe">;

const sameRefs = (left: ElementRef[], right: ElementRef[]) =>
	left.length === right.length && left.every((ref, i) =>
		ref.trackId === right[i].trackId && ref.elementId === right[i].elementId);

/**
 * A clip edit belongs to the selection that owned its focused field. Ordinary blur
 * releases this guard before committing. If a command (including undo) or a
 * different editor surface changes the selection while the field is still focused,
 * cancel the old draft instead of letting reused inspector controls adopt it.
 */
export function watchDraftSelection({
	selection,
	onChanged,
}: {
	selection: DraftSelection;
	onChanged: () => void;
}): () => void {
	const before = selection.getSelectedElements().map((ref) => ({ ...ref }));
	if (!before.length) return () => {};
	let active = true;
	const stop = selection.subscribe(() => {
		if (!active || sameRefs(before, selection.getSelectedElements())) return;
		release();
		onChanged();
	});
	function release() {
		if (!active) return;
		active = false;
		stop();
	}
	return release;
}
