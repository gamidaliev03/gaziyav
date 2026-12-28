import { isVisualElement } from "@/timeline/element-utils";
import { VISUAL_ELEMENT_TYPES, type EffectElement, type TimelineElement, type VisualElement } from "@/timeline/types";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import type { Effect } from "@/effects/types";

export type EffectTarget = VisualElement | EffectElement;

/** Effect layers apply their own settings first, followed by the same ordered effects as clips. */
export function isEffectTarget(element: TimelineElement): element is EffectTarget {
	return element.type === "effect" || isVisualElement(element);
}

/** A standalone layer's primary effect is addressed by the timeline element's own ID, not by a nested stack ID. */
export function primaryEffectInstance(element: TimelineElement): Effect | undefined {
	if (element.type !== "effect" || !element.effectType) return undefined;
	return { id: element.id, type: element.effectType, params: element.params, enabled: element.primaryEffectEnabled !== false };
}

export function isAdjustmentLayer(element: TimelineElement): element is EffectElement & { effectType: typeof COLOR_EFFECT_TYPE | null } {
	return element.type === "effect" && (element.effectType === COLOR_EFFECT_TYPE || element.effectType === null);
}

/** A layer can survive removal of its primary effect while retaining a color stage in its ordered stack. */
export function usesPrimaryColorSlot(element: TimelineElement): element is EffectElement & { effectType: typeof COLOR_EFFECT_TYPE | null } {
	return isAdjustmentLayer(element) && (element.effectType !== null || !element.effects?.some(effect => effect.type === COLOR_EFFECT_TYPE));
}

export const EFFECT_STACK_TARGET_TYPES: EffectTarget["type"][] = [...VISUAL_ELEMENT_TYPES, "effect"];
