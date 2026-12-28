import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { isEffectTarget, type EffectTarget } from "@/effects/targets";
import type { ParamValues } from "@/params";

function updateEffectParamsOnElement({
	element,
	effectId,
	params,
}: {
	element: EffectTarget;
	effectId: string;
	params: Partial<ParamValues>;
}): EffectTarget {
	const withParams = (base: ParamValues): ParamValues => {
		const next = { ...base };
		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined) next[key] = value;
		}
		return next;
	};
	// Primary standalone effects are keyed by the layer ID (the same key as toggle, remove and animation).
	if (element.type === "effect" && element.id === effectId && element.effectType !== null) {
		return { ...element, params: withParams(element.params) };
	}
	const effects = element.effects;
	if (!effects?.some(effect => effect.id === effectId)) return element;
	return {
		...element,
		effects: effects.map(effect => effect.id === effectId ? { ...effect, params: withParams(effect.params) } : effect),
	};
}

export class UpdateClipEffectParamsCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectId: string;
	private readonly params: Partial<ParamValues>;

	constructor({
		trackId,
		elementId,
		effectId,
		params,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
		params: Partial<ParamValues>;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.effectId = effectId;
		this.params = params;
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
				return updateEffectParamsOnElement({
					element: element as EffectTarget,
					effectId: this.effectId,
					params: this.params,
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
