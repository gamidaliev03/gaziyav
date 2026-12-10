import type { EffectPass } from "@/effects/types";
import type { ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";
import { BaseNode } from "./base-node";

export type EffectLayerNodeParams = {
	effectType: string;
	effectParams: ParamValues;
	timeOffset: number;
	duration: number;
	/** Immutable authored start time (ticks), preserved when extended by a layer transition. */
	authoredTimeOffset?: number;
	/** Immutable authored duration (ticks), preserved when extended by a layer transition. */
	authoredDuration?: number;
	/** Optional timeline element id for diagnostics / strict render errors. */
	elementId?: string;
	/** Optional effect instance id (primary layer id or grade-node effect id) for diagnostics. */
	effectId?: string;
	animation?: { effectId: string; channels: ElementAnimations };
};

export type ResolvedEffectLayerNodeState = {
	passes: EffectPass[];
};

export class EffectLayerNode extends BaseNode<
	EffectLayerNodeParams,
	ResolvedEffectLayerNodeState
> {}
