import { generateUUID } from "@/utils/id";
import { buildDefaultParamValues } from "@/params/registry";
import { effectsRegistry } from "./registry";
import { pinPassLuts } from "./luts/looks";
import type { ParamValues } from "@/params";
import type {
	Effect,
	EffectDefinition,
	EffectPass,
	EffectResourceIssue,
	EffectTimeContext,
} from "@/effects/types";
import { VISUAL_ELEMENT_TYPES } from "@/timeline";

export { effectsRegistry } from "./registry";
export { registerDefaultEffects } from "./definitions";

const staticPasses = new WeakMap<EffectDefinition, WeakMap<ParamValues, EffectPass[]>>();

export function resolveEffectPasses({
	definition,
	effectParams,
	width,
	height,
	time,
}: {
	definition: EffectDefinition;
	effectParams: ParamValues;
	width: number;
	height: number;
	time?: EffectTimeContext;
}): EffectPass[] {
	const renderer = definition.renderer;
	const originalParams = effectParams;
	let cache = staticPasses.get(definition);
	if (renderer.staticPasses && !cache) {
		cache = new WeakMap();
		staticPasses.set(definition, cache);
	}
	const cached = cache?.get(originalParams);
	if (cached) {
		pinPassLuts(cached);
		return cached;
	}
	// a setting the effect has and the saved layer doesn't (a retired twin's layer, a setting added later): its default
	if (definition.params.some((param) => !(param.key in effectParams))) {
		effectParams = { ...buildDefaultParamValues(definition.params), ...effectParams };
	}
	const passes = renderer.buildPasses?.({ effectParams, width, height, time }) ?? renderer.passes.map((pass) => ({
		shader: pass.shader,
		uniforms: pass.uniforms({ effectParams, width, height, time }),
	}));
	pinPassLuts(passes);
	cache?.set(originalParams, passes);
	return passes;
}

/**
 * Validates required serialized resources on an active effect before pass generation can collapse
 * invalid payloads into zero passes (RF-02).
 */
export function validateEffectResources({
	definition,
	effectParams,
}: {
	definition: EffectDefinition;
	effectParams: ParamValues;
}): EffectResourceIssue[] {
	if (!definition.validateResources) return [];
	const params = definition.params.some((param) => !(param.key in effectParams))
		? { ...buildDefaultParamValues(definition.params), ...effectParams }
		: effectParams;
	return definition.validateResources(params);
}

/** Builds the element-local time context from timeline ticks. */
export function buildEffectTimeContext({
	localTicks,
	durationTicks,
	ticksPerSecond,
	fps,
}: {
	localTicks: number;
	durationTicks: number;
	ticksPerSecond: number;
	fps: number;
}): EffectTimeContext {
	const time = Math.max(0, localTicks / ticksPerSecond);
	const duration = Math.max(0, durationTicks / ticksPerSecond);
	return {
		time,
		duration,
		progress: duration > 0 ? Math.min(1, time / duration) : 0,
		frame: Math.round(time * (fps > 0 ? fps : 30)),
	};
}

export const EFFECT_TARGET_ELEMENT_TYPES = VISUAL_ELEMENT_TYPES;

export function buildDefaultEffectInstance({
	effectType,
}: {
	effectType: string;
}): Effect {
	const definition = effectsRegistry.get(effectType);
	const params: ParamValues = buildDefaultParamValues(definition.params);

	return {
		id: generateUUID(),
		type: effectType,
		params,
		enabled: true,
	};
}
