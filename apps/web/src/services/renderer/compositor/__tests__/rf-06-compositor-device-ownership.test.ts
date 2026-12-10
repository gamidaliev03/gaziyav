import { afterEach, describe, expect, test } from "bun:test";
import { defineShaderSource } from "@/effects/shader-sources";
import {
	type GpuDevice,
	getShaderWarmupStatus,
	isWarming,
	onGpuDeviceLost,
	registerCompositorDevice,
	unregisterCompositorDevice,
	warmShader,
} from "@/services/renderer/compositor/pipeline-warmup";
import type { FrameDescriptor } from "@/services/renderer/compositor/types";
import {
	WasmCompositor,
	exportCompositor,
	wasmCompositor,
} from "@/services/renderer/compositor/wasm-compositor";

function createFakeGpuDevice(options: { mode?: "resolve" | "reject" | "manual" } = {}) {
	let loseDevice!: () => void;
	const lost = new Promise<void>((resolve) => {
		loseDevice = resolve;
	});
	const pending: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
	let compiles = 0;

	const device: GpuDevice = {
		createShaderModule: () => ({}),
		createBindGroupLayout: () => ({}),
		createPipelineLayout: () => ({}),
		createRenderPipelineAsync: () => {
			compiles += 1;
			if (options.mode === "reject") {
				return Promise.reject(new Error("synthetic foreign GPU compile rejection"));
			}
			if (options.mode === "manual") {
				return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
			}
			return Promise.resolve({});
		},
		lost,
	};

	return {
		device,
		getCompiles: () => compiles,
		resolvePending: async () => {
			for (const p of pending.splice(0)) p.resolve();
			await new Promise((r) => setTimeout(r, 0));
		},
		lose: async () => {
			loseDevice();
			await new Promise((r) => setTimeout(r, 0));
		},
	};
}

function makeSceneEffectFrame(shader: string): FrameDescriptor {
	return {
		width: 32,
		height: 32,
		clear: { color: [0, 0, 0, 1] },
		items: [
			{
				type: "sceneEffect",
				effectPassGroups: [[{ shader, uniforms: { u_time: 0 } }]],
			},
		],
	};
}

describe("RF-06: WasmCompositor owns and passes its own GPUDevice to warmup/gating", () => {
	const cleanups: Array<() => void> = [];

	afterEach(() => {
		for (const fn of cleanups.splice(0)) fn();
		wasmCompositor.clearOwnerDevice();
		exportCompositor.clearOwnerDevice();
	});

	test("ready compositor A is unaffected when compositor B's device fails or is warming, even when B was registered first", async () => {
		const shaderId = "rf06.isolated.shader";
		defineShaderSource({ id: shaderId, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv); }" });

		// Register bad/foreign device B FIRST (so B becomes primary if global fallback were used!)
		const devB = createFakeGpuDevice({ mode: "reject" });
		const devA = createFakeGpuDevice({ mode: "resolve" });
		const devC = createFakeGpuDevice({ mode: "manual" });
		cleanups.push(
			() => unregisterCompositorDevice(devB.device),
			() => unregisterCompositorDevice(devA.device),
			() => unregisterCompositorDevice(devC.device),
		);

		const framesA: FrameDescriptor[] = [];
		const framesB: FrameDescriptor[] = [];
		const framesC: FrameDescriptor[] = [];
		const compositorB = new WasmCompositor(true, {
			renderFrame: (frame) => framesB.push(frame),
			registerShader: () => true,
		});
		const compositorA = new WasmCompositor(false, {
			renderFrame: (frame) => framesA.push(frame),
			registerShader: () => true,
		});
		const compositorC = new WasmCompositor(true, {
			renderFrame: (frame) => framesC.push(frame),
			registerShader: () => true,
		});

		compositorB.setOwnerDevice(devB.device);
		compositorA.setOwnerDevice(devA.device);
		compositorC.setOwnerDevice(devC.device);

		await Promise.all([
			warmShader(shaderId, devA.device),
			warmShader(shaderId, devB.device),
		]);
		// Start warming on C without resolving
		void warmShader(shaderId, devC.device);

		expect(getShaderWarmupStatus(shaderId, devA.device).state).toBe("ready");
		expect(getShaderWarmupStatus(shaderId, devB.device).state).toBe("failed");
		expect(getShaderWarmupStatus(shaderId, devC.device).state).toBe("warming");
		expect(isWarming(devA.device)).toBe(false);
		expect(isWarming(devC.device)).toBe(true);

		const inputFrame = makeSceneEffectFrame(shaderId);

		// Compositor A draws the full frame with the effect pass intact despite B failing and C warming!
		compositorA.render(inputFrame, { complete: false });
		expect(compositorA.lastFrameIncomplete).toBe(false);
		expect(compositorA.lastFrameFailedShaders).toEqual([]);
		expect(framesA).toHaveLength(1);
		expect(framesA[0].items).toEqual(inputFrame.items);

		// Compositor B reports its own failure and drops the pass
		compositorB.render(inputFrame, { complete: false });
		expect(compositorB.lastFrameIncomplete).toBe(false);
		expect(compositorB.lastFrameFailedShaders).toEqual([shaderId]);
		expect(framesB[0].items).toEqual([]);

		// Compositor C marks its own frame incomplete while C is warming
		compositorC.render(inputFrame, { complete: false });
		expect(compositorC.lastFrameIncomplete).toBe(true);
		expect(compositorC.lastFrameFailedShaders).toEqual([]);
		expect(framesC[0].items).toEqual([]);

		await devC.resolvePending();
		compositorC.render(inputFrame, { complete: false });
		expect(compositorC.lastFrameIncomplete).toBe(false);
		expect(framesC[1].items).toEqual(inputFrame.items);
	});

	test("losing foreign device B resets ONLY compositor B and does NOT reset healthy compositor A", async () => {
		const shaderId = "rf06.deviceLoss.shader";
		defineShaderSource({ id: shaderId, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv) * 0.9; }" });

		const devA = createFakeGpuDevice({ mode: "resolve" });
		const devB = createFakeGpuDevice({ mode: "resolve" });
		cleanups.push(
			() => unregisterCompositorDevice(devA.device),
			() => unregisterCompositorDevice(devB.device),
		);

		wasmCompositor.setOwnerDevice(devA.device);
		exportCompositor.setOwnerDevice(devB.device, { dedicated: true });
		await Promise.all([
			warmShader(shaderId, devA.device),
			warmShader(shaderId, devB.device),
		]);

		const genABefore = wasmCompositor.getOwnerGeneration();
		const genBBefore = exportCompositor.getOwnerGeneration();

		const lostEvents: GpuDevice[] = [];
		cleanups.push(onGpuDeviceLost((d) => lostEvents.push(d)));

		// Lose exportCompositor's device B
		await devB.lose();

		expect(lostEvents).toEqual([devB.device]);
		// Export compositor B reset cleanly
		expect(exportCompositor.getOwnerDevice()).toBeNull();
		expect(exportCompositor.getOwnerGeneration()).toBeGreaterThan(genBBefore);
		// Foreground compositor A was NOT reset and keeps its ready shader!
		expect(wasmCompositor.getOwnerDevice()).toBe(devA.device);
		expect(wasmCompositor.getOwnerGeneration()).toBe(genABefore);
		expect(getShaderWarmupStatus(shaderId, wasmCompositor.getOwnerDevice()).state).toBe("ready");
	});

	test("compositor with explicit null owner (e.g. WebGL) does not consult foreign WebGPU device failures", async () => {
		const shaderId = "rf06.nullOwner.shader";
		defineShaderSource({ id: shaderId, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv); }" });

		const badForeign = createFakeGpuDevice({ mode: "reject" });
		cleanups.push(registerCompositorDevice(badForeign.device));
		await warmShader(shaderId, badForeign.device);
		expect(getShaderWarmupStatus(shaderId, badForeign.device).state).toBe("failed");

		const rendered: FrameDescriptor[] = [];
		const webglCompositor = new WasmCompositor(false, {
			renderFrame: (f) => rendered.push(f),
			registerShader: () => true,
		});
		webglCompositor.setOwnerDevice(null);

		const inputFrame = makeSceneEffectFrame(shaderId);
		webglCompositor.render(inputFrame, { complete: false });
		expect(webglCompositor.lastFrameIncomplete).toBe(false);
		expect(webglCompositor.lastFrameFailedShaders).toEqual([]);
		expect(rendered[0].items).toEqual(inputFrame.items);
	});
});
