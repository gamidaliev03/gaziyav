import { isVisualElement } from "@/timeline/element-utils";
import { VISUAL_ELEMENT_TYPES, type EffectElement, type TimelineElement, type VisualElement } from "@/timeline/types";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";

export type EffectTarget = VisualElement | EffectElement;

/** Effect layers apply their own settings first, followed by the same ordered effects as clips. */
export function isEffectTarget(element: TimelineElement): element is EffectTarget {
	return element.type === "effect" || isVisualElement(element);
}

export function isAdjustmentLayer(element: TimelineElement): element is EffectElement & { effectType: typeof COLOR_EFFECT_TYPE | null } {
	return element.type === "effect" && (element.effectType === COLOR_EFFECT_TYPE || element.effectType === null);
}

export const EFFECT_STACK_TARGET_TYPES: EffectTarget["type"][] = [...VISUAL_ELEMENT_TYPES, "effect"];
