/** The names of the lanes and the parameters «+» can add a lane for (English: the DOM translator says them in Russian). */
import { parseEffectParamPath } from "@/animation/param-paths";
import { ANIMATION_PROPERTY_PATHS, type AnimationPath } from "@/animation/types";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { getPropertyLabel } from "@/timeline/components/expanded-layout";
import { isVisualElement } from "@/timeline/element-utils";
import type { TimelineElement } from "@/timeline/types";
import { buildEffectParamPath } from "@/animation/param-paths";

export function laneLabel(element: TimelineElement, path: AnimationPath): string {
	const effectPath = parseEffectParamPath({ propertyPath: path });
	if (effectPath && isVisualElement(element)) {
		const effect = element.effects?.find((candidate) => candidate.id === effectPath.effectId);
		if (effect) {
			registerDefaultEffects();
			const definition = effectsRegistry.has(effect.type) ? effectsRegistry.get(effect.type) : null;
			const param = definition?.params.find((candidate) => candidate.key === effectPath.paramKey);
			if (param?.label) return param.label;
		}
	}
	return getPropertyLabel(path);
}

export interface AddableGroup {
	/** An effect's name (a submenu); null: the clip's own parameters. */
	name: string | null;
	items: Array<{ path: AnimationPath; label: string }>;
}

const OWN_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
	["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate", "opacity"],
	["volume", "pan"],
	["color", "background.color", "background.paddingX", "background.paddingY", "background.offsetX", "background.offsetY", "background.cornerRadius"],
];

/** What «+» offers: the clip's parameters that can animate and have no lane yet, then its effects' parameters. */
export function addableLanes(element: TimelineElement, shown: ReadonlySet<AnimationPath>): AddableGroup[] {
	const groups: AddableGroup[] = [];
	for (const group of OWN_GROUPS) {
		const items = group
			.filter((path) => (ANIMATION_PROPERTY_PATHS as readonly string[]).includes(path) && !shown.has(path))
			.filter((path) => resolveAnimationTarget({ element, path }) !== null)
			.map((path) => ({ path, label: getPropertyLabel(path) }));
		if (items.length) groups.push({ name: null, items });
	}
	if (isVisualElement(element) && element.effects?.length) {
		registerDefaultEffects();
		for (const effect of element.effects) {
			if (!effectsRegistry.has(effect.type)) continue;
			const definition = effectsRegistry.get(effect.type);
			const items = definition.params
				.filter((param) => param.type === "number" && param.keyframable !== false)
				.map((param) => ({ path: buildEffectParamPath({ effectId: effect.id, paramKey: param.key }), label: param.label }))
				.filter((item) => !shown.has(item.path) && resolveAnimationTarget({ element, path: item.path }) !== null);
			if (items.length) groups.push({ name: definition.name, items });
		}
	}
	return groups;
}
