import type { ChannelData, EffectParamPath, ElementAnimations, SelectedKeyframeRef } from "@/animation/types";
import type { ParamDefinition, ParamValues } from "@/params";
import { removeElementKeyframe } from "./keyframes";
import { resolveAnimationPathValueAtTime } from "./resolve";
import {
	EFFECT_PARAM_PATH_PREFIX,
	EFFECT_PARAM_PATH_SUFFIX,
	buildEffectParamPath,
	isEffectParamPath,
	parseEffectParamPath,
} from "./param-paths";

export {
	EFFECT_PARAM_PATH_PREFIX,
	EFFECT_PARAM_PATH_SUFFIX,
	buildEffectParamPath,
	isEffectParamPath,
	parseEffectParamPath,
};

export function hasChannelKeyframes(channelData: ChannelData | undefined): boolean {
	if (!channelData) return false;
	if ("keys" in channelData && Array.isArray(channelData.keys)) {
		return channelData.keys.length > 0;
	}
	for (const component of Object.values(channelData)) {
		if (component && Array.isArray(component.keys) && component.keys.length > 0) {
			return true;
		}
	}
	return false;
}

export function buildEffectParamPaths({
	effectId,
	paramKeys,
}: {
	effectId: string;
	paramKeys: readonly string[];
}): EffectParamPath[] {
	return paramKeys.map((paramKey) => buildEffectParamPath({ effectId, paramKey }));
}

export function hasEffectParamAnimation({
	animations,
	effectId,
	paramKeys,
}: {
	animations: ElementAnimations | undefined;
	effectId: string | undefined;
	paramKeys: readonly string[];
}): boolean {
	if (!animations || !effectId) return false;
	return paramKeys.some((paramKey) => hasChannelKeyframes(animations[buildEffectParamPath({ effectId, paramKey })]));
}

export function removeEffectParamAnimations({
	animations,
	effectId,
	paramKeys,
}: {
	animations: ElementAnimations | undefined;
	effectId: string | undefined;
	paramKeys: readonly string[];
}): { animations: ElementAnimations | undefined; removedPaths: EffectParamPath[] } {
	if (!animations || !effectId) return { animations, removedPaths: [] };
	const targetPaths = new Set<string>(buildEffectParamPaths({ effectId, paramKeys }));
	const removedPaths: EffectParamPath[] = [];
	const keptEntries: Array<[string, ChannelData | undefined]> = [];
	for (const [path, channel] of Object.entries(animations)) {
		if (targetPaths.has(path)) {
			removedPaths.push(path as EffectParamPath);
		} else {
			keptEntries.push([path, channel]);
		}
	}
	if (removedPaths.length === 0) return { animations, removedPaths };
	return {
		animations: keptEntries.length > 0 ? Object.fromEntries(keptEntries) : undefined,
		removedPaths,
	};
}

export function filterSelectedKeyframesForRemovedPaths({
	selectedKeyframes,
	anchorKeyframe,
	trackId,
	elementId,
	removedPaths,
}: {
	selectedKeyframes: readonly SelectedKeyframeRef[];
	anchorKeyframe: SelectedKeyframeRef | null;
	trackId: string;
	elementId: string;
	removedPaths: readonly string[];
}): {
	selectedKeyframes: SelectedKeyframeRef[];
	anchorKeyframe: SelectedKeyframeRef | null;
	changed: boolean;
} {
	if (removedPaths.length === 0 || (selectedKeyframes.length === 0 && !anchorKeyframe)) {
		return { selectedKeyframes: [...selectedKeyframes], anchorKeyframe, changed: false };
	}
	const removedSet = new Set(removedPaths);
	const isRemoved = (ref: SelectedKeyframeRef) =>
		ref.trackId === trackId && ref.elementId === elementId && removedSet.has(ref.propertyPath);
	const nextSelected = selectedKeyframes.filter((ref) => !isRemoved(ref));
	const nextAnchor = anchorKeyframe && isRemoved(anchorKeyframe) ? null : anchorKeyframe;
	const changed = nextSelected.length !== selectedKeyframes.length || nextAnchor !== anchorKeyframe;
	return { selectedKeyframes: nextSelected, anchorKeyframe: nextAnchor, changed };
}

export function resolveEffectParamsAtTime({
	effectId,
	params,
	animations,
	localTime,
	paramDefinitions,
}: {
	effectId: string;
	params: ParamValues;
	animations: ElementAnimations | undefined;
	localTime: number;
	/** Saved effects may omit newer/legacy settings; resolve declared defaults before their animation. */
	paramDefinitions?: readonly ParamDefinition[];
}): ParamValues {
	if (!animations) return params;
	const prefix = `${EFFECT_PARAM_PATH_PREFIX}${effectId}${EFFECT_PARAM_PATH_SUFFIX}`;
	let resolved: ParamValues | undefined;
	for (const propertyPath of Object.keys(animations)) {
		if (!propertyPath.startsWith(prefix)) continue;
		const paramKey = propertyPath.slice(prefix.length);
		const channel = animations[propertyPath as EffectParamPath];
		if (!channel) continue;
		const hasBase = Object.hasOwn(params, paramKey);
		// Keyframe authoring uses the effect's declared default when a legacy base setting is absent.
		// The renderer must do the same before pass generation, not after it. Never revive an orphan
		// path for a parameter that the current effect definition does not declare or cannot animate.
		const fallbackValue = hasBase
			? params[paramKey]
			: paramDefinitions?.find(param => param.key === paramKey && param.keyframable !== false)?.default;
		if (fallbackValue === undefined) continue;
		const value = resolveAnimationPathValueAtTime({
			animations,
			propertyPath: propertyPath as EffectParamPath,
			localTime: Math.max(0, localTime),
			fallbackValue,
		});
		if (value !== fallbackValue || (!hasBase && hasChannelKeyframes(channel))) {
			resolved ??= { ...params };
			resolved[paramKey] = value;
		}
	}
	return resolved ?? params;
}

export function removeEffectParamKeyframe({
	animations,
	effectId,
	paramKey,
	keyframeId,
}: {
	animations: ElementAnimations | undefined;
	effectId: string;
	paramKey: string;
	keyframeId: string;
}): ElementAnimations | undefined {
	return removeElementKeyframe({
		animations,
		propertyPath: buildEffectParamPath({ effectId, paramKey }),
		keyframeId,
	});
}
