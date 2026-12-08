import { Command, type CommandResult } from "@/commands/base-command";
import { parseEffectParamPath } from "@/animation/effect-param-channel";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { isEffectTarget, type EffectTarget } from "@/effects/targets";

function removeEffectFromElement({
	element,
	effectId,
}: {
	element: EffectTarget;
	effectId: string;
}): EffectTarget {
	const currentEffects = element.effects ?? [];
	const filtered = currentEffects.filter((effect) => effect.id !== effectId);
	if (filtered.length === currentEffects.length) return element;
	const animations = Object.fromEntries(Object.entries(element.animations ?? {}).filter(([propertyPath]) => parseEffectParamPath({ propertyPath })?.effectId !== effectId));
	return { ...element, effects: filtered, animations: Object.keys(animations).length ? animations : undefined };
}

export class RemoveClipEffectCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectId: string;

	constructor({
		trackId,
		elementId,
		effectId,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.effectId = effectId;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isEffectTarget,
			update: (element) => removeEffectFromElement({
				element: element as EffectTarget,
				effectId: this.effectId,
			}),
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
