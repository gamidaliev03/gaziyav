import { EditorCore } from "@/core";
import { Command, type CommandResult } from "@/commands/base-command";
import { type ElementUpdate, planElementUpdates } from "@/timeline/element-update-plan";
import type { SceneTracks } from "@/timeline/types";

export class UpdateElementsCommand extends Command {
	private savedState: SceneTracks | null = null;
	/** The magnet when the step was first made: its redo fits a slower clip the same way. */
	private magnetic: boolean | null = null;
	private readonly updates: ElementUpdate[];

	constructor({
		updates,
	}: {
		updates: ElementUpdate[];
	}) {
		super();
		this.updates = updates;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		const fps = editor.project.getActiveOrNull()?.settings.fps;
		if (fps && this.updates.some(({ patch }) => "retime" in patch)) this.magnetic ??= editor.command.isRippleEnabled;
		editor.timeline.updateTracks(planElementUpdates({
			before: this.savedState,
			updates: this.updates,
			fps,
			magnetic: this.magnetic ?? editor.command.isRippleEnabled,
		}));
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}
}
