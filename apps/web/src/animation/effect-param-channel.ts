import type { EffectParamPath, ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";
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

export function resolveEffectParamsAtTime({
	effectId,
	params,
	animations,
	localTime,
}: {
	effectId: string;
	params: ParamValues;
	animations: ElementAnimations | undefined;
	localTime: number;
}): ParamValues {
	if (!animations) return params;
	const prefix = `${EFFECT_PARAM_PATH_PREFIX}${effectId}${EFFECT_PARAM_PATH_SUFFIX}`;
	let resolved: ParamValues | undefined;
	for (const propertyPath of Object.keys(animations)) {
		if (!propertyPath.startsWith(prefix)) continue;
		const paramKey = propertyPath.slice(prefix.length);
		if (!Object.hasOwn(params, paramKey) || !animations[propertyPath as EffectParamPath]) continue;
		const fallbackValue = params[paramKey];
		const value = resolveAnimationPathValueAtTime({
			animations,
			propertyPath: propertyPath as EffectParamPath,
			localTime: Math.max(0, localTime),
			fallbackValue,
		});
		if (value !== fallbackValue) {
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
