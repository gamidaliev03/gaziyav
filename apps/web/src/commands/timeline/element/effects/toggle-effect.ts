import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { isEffectTarget, type EffectTarget } from "@/effects/targets";
import { COLOR_COMPONENT_ENABLED_PARAM, COLOR_EFFECT_TYPE, colorComponentEnabled } from "@/effects/definitions/studio/color";
import type { ColorComponent, EffectScope } from "@/effects/types";
import type { ParamValues } from "@/params";

function toggleColorComponent(params: ParamValues, enabled: boolean, component: ColorComponent): ParamValues {
	const next = { ...params, [COLOR_COMPONENT_ENABLED_PARAM[component]]: !(enabled && colorComponentEnabled(params, component)) };
	if (!enabled) {
		const other = component === "filter" ? "adjustment" : "filter";
		next[COLOR_COMPONENT_ENABLED_PARAM[other]] = false;
	}
	return next;
}

export function toggleEffectOnElement({
	element,
	effectId,
	scope = "effect",
}: {
	element: EffectTarget;
	effectId: string;
	scope?: EffectScope;
}): EffectTarget {
	if (element.type === "effect" && element.id === effectId && element.effectType) {
		const enabled = element.primaryEffectEnabled !== false;
		if (scope === "effect") return { ...element, primaryEffectEnabled: !enabled };
		if (element.effectType !== COLOR_EFFECT_TYPE) return element;
		return { ...element, primaryEffectEnabled: true, params: toggleColorComponent(element.params, enabled, scope) };
	}
	const currentEffects = element.effects;
	if (!currentEffects?.some((effect) => effect.id === effectId)) return element;
	const effects = currentEffects.map((effect) => {
		if (effect.id !== effectId) return effect;
		const enabled = effect.enabled !== false;
		if (scope === "effect") return { ...effect, enabled: !enabled };
		if (effect.type !== COLOR_EFFECT_TYPE) return effect;
		return { ...effect, enabled: true, params: toggleColorComponent(effect.params, enabled, scope) };
	});
	return { ...element, effects };
}

export class ToggleClipEffectCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectId: string;
	private readonly scope: EffectScope;

	constructor({
		trackId,
		elementId,
		effectId,
		scope = "effect",
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
		scope?: EffectScope;
	}) {
		super();
		this.trackId = trackId;
		this.elementId = elementId;
		this.effectId = effectId;
		this.scope = scope;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			elementId: this.elementId,
			elementPredicate: isEffectTarget,
			update: (element) => toggleEffectOnElement({ element: element as EffectTarget, effectId: this.effectId, scope: this.scope }),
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
