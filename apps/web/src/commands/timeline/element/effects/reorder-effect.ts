import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { isEffectTarget, type EffectTarget } from "@/effects/targets";

function reorderEffectsOnElement({
	element,
	fromIndex,
	toIndex,
}: {
	element: EffectTarget;
	fromIndex: number;
	toIndex: number;
}): EffectTarget {
	const effects = [...(element.effects ?? [])];
	if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex) || fromIndex < 0 || toIndex < 0 || fromIndex >= effects.length || toIndex >= effects.length || fromIndex === toIndex) return element;
	const [moved] = effects.splice(fromIndex, 1);
	effects.splice(toIndex, 0, moved);
	return { ...element, effects };
}

export class ReorderClipEffectsCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly fromIndex: number;
	private readonly toIndex: number;

	constructor({
		trackId,
		elementId,
		fromIndex,
		toIndex,
	}: {
		trackId: string;
		elementId: string;
		fromIndex: number;
		toIndex: number;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.fromIndex = fromIndex;
		this.toIndex = toIndex;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isEffectTarget,
		update: (element) => {
			return reorderEffectsOnElement({
				element: element as EffectTarget,
				fromIndex: this.fromIndex,
				toIndex: this.toIndex,
			});
			},
		});

		editor.timeline.updateTracks(updatedTracks);
		return undefined;
	}

	undo(): void {
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
		}
	}
}
