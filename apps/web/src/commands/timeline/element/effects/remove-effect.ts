import { Command, type CommandResult } from "@/commands/base-command";
import { parseEffectParamPath } from "@/animation/param-paths";
import type { ElementAnimations } from "@/animation/types";
import { EditorCore } from "@/core";
import { updateElementInSceneTracks, type SceneTracks } from "@/timeline";
import { findElementOnTrack } from "@/timeline/element-index";
import { isEffectTarget, type EffectTarget } from "@/effects/targets";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { hasColorAdjustment, hasColorLook, isFilterParam, withoutAdjustmentParams, withoutFilterParams } from "@/effects/clip-effect-list";
import type { Effect } from "@/effects/types";
import { DeleteElementsCommand } from "../delete-elements";

export type EffectRemovalScope = "effect" | "filter" | "adjustment";

function withoutEffectKeys(animations: ElementAnimations | undefined, effectId: string, scope: EffectRemovalScope): ElementAnimations | undefined {
	const kept = Object.entries(animations ?? {}).filter(([propertyPath]) => {
		const path = parseEffectParamPath({ propertyPath });
		if (path?.effectId !== effectId) return true;
		return scope === "filter" ? !isFilterParam(path.paramKey) : scope === "adjustment" && isFilterParam(path.paramKey);
	});
	return kept.length ? Object.fromEntries(kept) : undefined;
}

function removeEffectFromElement(element: EffectTarget, effectId: string, scope: EffectRemovalScope): EffectTarget {
	const effects = element.effects ?? [];
	const primaryType = element.type === "effect" && element.id === effectId ? element.effectType : null;
	const effect = primaryType
		? { id: effectId, type: primaryType, params: element.params, enabled: true }
		: effects.find((entry) => entry.id === effectId);
	if (!effect || (scope !== "effect" && effect.type !== COLOR_EFFECT_TYPE)) return element;

	let replacement: Effect | null = null;
	const animations = withoutEffectKeys(element.animations, effectId, scope);
	if (scope === "filter") {
		if (!hasColorLook(effect.params)) return element;
		const params = withoutFilterParams(effect.params);
		if (hasColorAdjustment(params, effectId, animations)) replacement = { ...effect, params };
	} else if (scope === "adjustment" && hasColorLook(effect.params)) {
		replacement = { ...effect, params: withoutAdjustmentParams(effect.params) };
	}

	if (primaryType && element.type === "effect") {
		if (replacement) return { ...element, params: replacement.params, animations };
		return { ...element, effectType: null, params: {}, animations };
	}
	return {
		...element,
		effects: effects.flatMap((entry) => entry.id !== effectId ? [entry] : replacement ? [replacement] : []),
		animations: replacement ? animations : withoutEffectKeys(animations, effectId, "effect"),
	};
}

export class RemoveClipEffectCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly trackId: string;
	private readonly elementId: string;
	private readonly effectId: string;
	private readonly scope: EffectRemovalScope;

	constructor({
		trackId,
		elementId,
		effectId,
		scope = "effect",
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
		scope?: EffectRemovalScope;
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

		const ref = { trackId: this.trackId, elementId: this.elementId };
		const current = findElementOnTrack({ tracks: this.savedState, ...ref })?.element;
		if (!current || !isEffectTarget(current)) return;
		const next = removeEffectFromElement(current, this.effectId, this.scope);
		if (next === current) return;
		if (next.type === "effect" && next.effectType === null && !next.effects?.length && !next.transition) {
			return new DeleteElementsCommand({ elements: [ref] }).execute();
		}
		const updatedTracks = updateElementInSceneTracks({
			tracks: this.savedState,
			...ref,
			update: () => next,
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
