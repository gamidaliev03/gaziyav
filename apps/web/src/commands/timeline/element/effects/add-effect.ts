import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { isEffectTarget, type EffectTarget } from "@/effects/targets";
import { buildDefaultEffectInstance } from "@/effects";
import { isColorEffect, withColorEffect } from "@/effects/effect-order";
import type { ParamValues } from "@/params";

function addEffectToElement({
	element,
	effectType,
	params,
}: {
	element: EffectTarget;
	effectType: string;
	params?: ParamValues;
}): { element: EffectTarget; effectId: string } {
	const currentEffects = element.effects ?? [];
	// A filter dropped on a clip that is already graded changes that grade's look: no second grade stacked on top. Only
	// the colour correction merges: every other effect is its own link, so a second one of the same kind is a second
	// link and never a silent change of the first one (the set's Light Leak on a clip that has its own).
	const existing = params && isColorEffect({ type: effectType }) ? currentEffects.find((effect) => effect.type === effectType) : undefined;
	if (existing) {
		const merged = { ...existing, params: { ...existing.params, ...params } };
		return {
			element: { ...element, effects: currentEffects.map((effect) => (effect.id === existing.id ? merged : effect)) },
			effectId: merged.id,
		};
	}
	const instance = buildDefaultEffectInstance({ effectType });
	const added = params ? { ...instance, params: { ...instance.params, ...params } } : instance;
	// the colour correction goes before the grade nodes (the colourist's window shows it as their first row)
	const effects = isColorEffect(added) ? withColorEffect(currentEffects, added) : [...currentEffects, added];
	return { element: { ...element, effects }, effectId: added.id };
}

export class AddClipEffectCommand extends Command {
	private savedState: SceneTracks | null = null;
	private effectId: string | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectType: string;
	private readonly params?: ParamValues;

	constructor({
		trackId,
		elementId,
		effectType,
		params,
	}: {
		trackId: string;
		elementId: string;
		effectType: string;
		params?: ParamValues;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.effectType = effectType;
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
			const updated = addEffectToElement({
				element: element as EffectTarget,
				effectType: this.effectType,
				params: this.params,
			});
			this.effectId = updated.effectId;
			return updated.element;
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

	getEffectId(): string | null {
		return this.effectId;
	}
}
