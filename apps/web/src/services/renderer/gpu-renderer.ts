import {
	applyEffectPasses,
	applyMaskFeather as applyMaskFeatherWasm,
	initializeGpu,
} from "opencut-wasm";
import type { EffectPass, EffectUniformValue } from "@/effects/types";
import {
	captureDeviceDuring,
	captureGpuDevices,
	setPrimaryEngineDevice,
} from "./compositor/pipeline-warmup";
import { wasmCompositor } from "./compositor/wasm-compositor";
import { ensurePassShadersRegistered } from "./compositor/shader-registration";

let gpuAvailable = false;
let initPromise: Promise<void> | null = null;

export function initializeGpuRenderer(): Promise<void> {
	if (!initPromise) {
		// Keeps the engine's device for compiling shaders in the background (pipeline-warmup.ts).
		captureGpuDevices();
		initPromise = captureDeviceDuring(() => initializeGpu())
			.then(({ device }) => {
				gpuAvailable = true;
				if (device) {
					setPrimaryEngineDevice(device);
					wasmCompositor.setOwnerDevice(device);
				}
			})
			.catch((error: unknown) => {
				gpuAvailable = false;
				const message = error instanceof Error ? error.message : String(error);
				console.warn(`GPU renderer unavailable: ${message}`);
			});
	}
	return initPromise;
}

export function isGpuAvailable(): boolean {
	return gpuAvailable;
}

export const gpuRenderer = {
	applyEffect({
		source,
		orig,
		width,
		height,
		passes,
	}: {
		source: OffscreenCanvas;
		/** Second input (`orig` in WGSL) — the incoming clip for transitions. */
		orig?: OffscreenCanvas;
		width: number;
		height: number;
		passes: EffectPass[];
	}): OffscreenCanvas {
		if (passes.length === 0 || !gpuAvailable) {
			return source;
		}
		ensurePassShadersRegistered([passes]);

		return applyEffectPasses({
			source,
			...(orig ? { orig } : {}),
			width,
			height,
			passes: serializeEffectPasses(passes),
		});
	},

	applyMaskFeather({
		maskCanvas,
		width,
		height,
		feather,
	}: {
		maskCanvas: OffscreenCanvas;
		width: number;
		height: number;
		feather: number;
	}): OffscreenCanvas {
		if (!gpuAvailable) {
			return maskCanvas;
		}

		return applyMaskFeatherWasm({
			mask: maskCanvas,
			width,
			height,
			feather,
		});
	},
};

function serializeEffectPasses(passes: EffectPass[]) {
	return passes.map((pass) => ({
		shader: pass.shader,
		textures: pass.textures ?? [],
		uniforms: Object.entries(pass.uniforms).map(([name, value]) => ({
			name,
			value: normalizeUniformValue(value),
		})),
	}));
}

function normalizeUniformValue(value: EffectUniformValue): number[] {
	return typeof value === "number" ? [value] : value;
}
