import type { EditorSelectionPatch } from "@/selection/editor-selection";
import type { ElementRef } from "@/timeline/types";

export type CommandCommitStatus = "committed" | "unchanged" | "rejected";

export interface CommandResult {
	selection?: EditorSelectionPatch;
	status?: CommandCommitStatus;
}

export function createElementSelectionResult(
	selectedElements: ElementRef[],
): CommandResult {
	return {
		selection: {
			selectedElements,
			selectedKeyframes: [],
			keyframeSelectionAnchor: null,
			selectedMaskPoints: null,
		},
	};
}

export abstract class Command {
	abstract execute(): CommandResult | undefined;

	/** True when the command moves the following clips itself: the magnet's ripple isn't applied on top of it. */
	get ripplesItself(): boolean {
		return false;
	}

	undo(): void {
		throw new Error("Undo not implemented for this command");
	}

	redo(): CommandResult | undefined {
		return this.execute();
	}
}
