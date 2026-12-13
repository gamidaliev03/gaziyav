import { Command, type CommandResult } from "@/commands/base-command";
import type { EditorSelectionPatch } from "@/selection/editor-selection";
import type { ElementRef, SceneTracks } from "@/timeline";
import { EditorCore } from "@/core";

export class TracksSnapshotCommand extends Command {
	constructor({
		before,
		after,
		sceneId,
		selection,
		selectionPatch,
	}: {
		before: SceneTracks;
		after: SceneTracks;
		/** Optional scene binding: prevents executing/undoing against a different scene (DATA-10). */
		sceneId?: string;
		/** Optional element selection to apply after committing the snapshot. */
		selection?: ElementRef[];
		/** Optional atomic selection patch applied inside CommandManager execute/redo before selectionAfter snapshot (RF-07). */
		selectionPatch?: EditorSelectionPatch;
	}) {
		super();
		this.before = before;
		this.after = after;
		this.sceneId = sceneId;
		this.selection = selection;
		this.selectionPatch = selectionPatch;
	}

	private before: SceneTracks;
	private after: SceneTracks;
	private sceneId?: string;
	private selection?: ElementRef[];
	private selectionPatch?: EditorSelectionPatch;

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		if (this.sceneId && editor.scenes.getActiveSceneOrNull()?.id !== this.sceneId) {
			// A silent skip would commit earlier media and format changes in the batch.
			return { status: "rejected" };
		}
		editor.timeline.updateTracks(this.after);
		if (this.selectionPatch) {
			return { selection: this.selectionPatch };
		}
		if (this.selection) {
			return {
				selection: {
					selectedElements: this.selection,
					selectedKeyframes: [],
					keyframeSelectionAnchor: null,
					selectedMaskPoints: null,
				},
			};
		}
		return undefined;
	}

	undo(): void {
		const editor = EditorCore.getInstance();
		if (this.sceneId && editor.scenes.getActiveSceneOrNull()?.id !== this.sceneId) {
			return;
		}
		editor.timeline.updateTracks(this.before);
	}
}
