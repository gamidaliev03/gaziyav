import { isVisualElement } from "@/timeline/element-utils";
import { VISUAL_ELEMENT_TYPES, type EffectElement, type TimelineElement, type VisualElement } from "@/timeline/types";

export type EffectTarget = VisualElement | EffectElement;

/** Effect layers apply their own settings first, followed by the same ordered effects as clips. */
export function isEffectTarget(element: TimelineElement): element is EffectTarget {
	return element.type === "effect" || isVisualElement(element);
}

export const EFFECT_STACK_TARGET_TYPES: EffectTarget["type"][] = [...VISUAL_ELEMENT_TYPES, "effect"];
