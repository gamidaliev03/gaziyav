// The one way a constant speed is set on a clip — from the inspector's Speed row and from the bar on the clip alike:
// one command (one ⌘Z), the clip's new length and its neighbours by the command's own rules (the magnetic main track
// packs, any other track keeps the next clip where it is), the linked sound by the Linkage that follows every command.
import type { EditorCore } from "@/core";
import type { RetimeConfig } from "@/timeline/types";
import { constantRetimeFrom, isSpeedChange } from "./speed-input";

export interface ClipRef {
	trackId: string;
	elementId: string;
}

/** The clip's retime as saved (not as a preview shows it); `fallback` when the clip is not found. */
export function committedRetimeOf(editor: EditorCore, { trackId, elementId }: ClipRef, fallback?: RetimeConfig): RetimeConfig | undefined {
	const [found] = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] });
	const committed = found?.element;
	return committed && (committed.type === "video" || committed.type === "audio") ? committed.retime : fallback;
}

/**
 * Sets a constant speed (optical flow and frame-rate settings stay, a speed curve goes). `maintainPitch` absent: as
 * the clip has it. Returns false, with no undo step, when the clip already plays at that speed.
 */
export function commitConstantSpeed({
	editor,
	trackId,
	elementId,
	rate,
	maintainPitch,
	fallback,
	force = false,
}: ClipRef & {
	editor: EditorCore;
	rate: number;
	maintainPitch?: boolean;
	/** The retime to build on when the clip is not found among the saved ones. */
	fallback?: RetimeConfig;
	/** Commit even when nothing differs (the inspector's reset of a speed curve to its average). */
	force?: boolean;
}): boolean {
	const committed = committedRetimeOf(editor, { trackId, elementId }, fallback);
	const pitch = maintainPitch ?? committed?.maintainPitch ?? false;
	const curved = committed?.mode === "curve" && !!committed.curve;
	if (!force && !curved && !isSpeedChange({ committed, rate, maintainPitch: pitch })) return false;
	editor.timeline.updateElementRetime({ trackId, elementId, retime: constantRetimeFrom({ committed, rate, maintainPitch: pitch }) });
	return true;
}
