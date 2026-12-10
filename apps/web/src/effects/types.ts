import type { ParamDefinition, ParamValues } from "@/params";

export type ColorComponent = "adjustment" | "filter";
export type EffectScope = "effect" | ColorComponent;

export interface Effect {
	id: string;
	type: string;
	params: ParamValues;
	enabled: boolean;
}

export type EffectUniformValue = number | number[];

/**
 * One auxiliary texture binding slot (`aux0` or `aux1`) on an effect pass.
 * A non-empty string names a required texture id; `null` explicitly marks an
 * intentionally unbound optional slot (for example neutral curves on `aux0`
 * when a LUT is bound on `aux1`) and is never treated as a missing texture.
 */
export type EffectPassTextureSlot = string | null;

export interface EffectPass {
	shader: string;
	uniforms: Record<string, EffectUniformValue>;
	/** Compositor texture ids bound to aux0/aux1 (LUT strips, curves, masks); `null` = unbound optional slot. */
	textures?: EffectPassTextureSlot[];
}

/**
 * Element-local time for animated effects. Identical in preview and export:
 * both derive it from the same timeline time.
 */
export interface EffectTimeContext {
	/** Seconds since the element (or transition) started. */
	time: number;
	/** Element (or transition) duration in seconds. */
	duration: number;
	/** 0..1 through the element / transition. */
	progress: number;
	/** Element-local frame index (deterministic noise seed). */
	frame: number;
}

export interface EffectRenderParams {
	effectParams: ParamValues;
	width: number;
	height: number;
	time?: EffectTimeContext;
}

export interface EffectPassTemplate {
	shader: string;
	uniforms(params: EffectRenderParams): Record<string, EffectUniformValue>;
}

export interface EffectRendererConfig {
	passes: EffectPassTemplate[];
	buildPasses?: (params: EffectRenderParams) => EffectPass[];
	/** This renderer uses only its immutable effect params, independent of frame time and size. */
	staticPasses?: true;
}

/** A runtime WGSL shader body (`fn effect(uv: vec2f) -> vec4f`). */
export interface EffectShaderSource {
	id: string;
	wgsl: string;
}

/** A missing or invalid required serialized resource on an active effect (RF-02). */
export interface EffectResourceIssue {
	/** Machine-readable resource kind (e.g. "custom-lut"). */
	resource: string;
	/** Machine-readable failure reason (e.g. "missing-lut-data" | "corrupt-lut-data"). */
	reason: string;
	/** Human-readable diagnosis shown in preview and strict export errors. */
	message: string;
}

export interface EffectDefinition {
	type: string;
	name: string;
	keywords: string[];
	params: ParamDefinition[];
	renderer: EffectRendererConfig;
	/** Grouping in the Effects tab. */
	category?: string;
	/** Runtime shaders this effect needs; registered lazily with the engine. */
	shaders?: EffectShaderSource[];
	/**
	 * Validates required serialized resources for an active (non-bypassed) effect instance
	 * before pass generation can fold it to 0 passes (RF-02).
	 */
	validateResources?: (params: ParamValues) => EffectResourceIssue[];
	/** Hidden from the Effects grid (e.g. color correction lives in «Цвет»). */
	hidden?: boolean;
	/** Parameter overrides for the tile preview only (effects that are neutral by default). */
	thumbnailParams?: Record<string, number | string | boolean>;
}
