import { cloneAnimations } from "@/animation";
import { remapEffectParamAnimationOwner } from "@/animation/param-paths";
import type { TimelineElement } from "@/timeline";

/**
 * A copy of a clip under a new id with its own keyframe ids (⌥-drag, the magnet's ⌥ insert). With the original's
 * keyframe ids, selecting or dragging a keyframe on one clip also matched the other's.
 */
export function copyElementWithFreshKeyframes(element: TimelineElement, id: string): TimelineElement {
	return {
		...element,
		id,
		animations: cloneAnimations({
			animations: element.type === "effect" && element.effectType
				? remapEffectParamAnimationOwner({ animations: element.animations, fromEffectId: element.id, toEffectId: id })
				: element.animations,
			shouldRegenerateKeyframeIds: true,
		}),
	};
}
