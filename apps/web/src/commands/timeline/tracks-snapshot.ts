import { Command, type CommandResult } from "@/commands/base-command";
import type { ElementRef, SceneTracks } from "@/timeline";
import { EditorCore } from "@/core";

export class TracksSnapshotCommand extends Command {
	constructor({
		before,
		after,
		sceneId,
		selection,
	}: {
		before: SceneTracks;
		after: SceneTracks;
		/** Optional scene binding: prevents executing/undoing against a different scene (DATA-10). */
		sceneId?: string;
		/** Optional element selection to apply after committing the snapshot. */
		selection?: ElementRef[];
	}) {
		super();
		this.before = before;
		this.after = after;
		this.sceneId = sceneId;
		this.selection = selection;
	}

	private before: SceneTracks;
	private after: SceneTracks;
	private sceneId?: string;
	private selection?: ElementRef[];

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		if (this.sceneId && editor.scenes.getActiveSceneOrNull()?.id !== this.sceneId) {
			return undefined;
		}
		editor.timeline.updateTracks(this.after);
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
