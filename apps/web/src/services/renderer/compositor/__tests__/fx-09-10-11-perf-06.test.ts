import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { defineShaderSource } from "@/effects/shader-sources";
import type { EffectPass } from "@/effects/types";
import { VideoNode } from "../../nodes/video-node";
import { RootNode } from "../../nodes/root-node";
import type { CanvasRenderer } from "../../canvas-renderer";
import { collectAuxTextures, registerAuxTextureProvider } from "../aux-textures";
import { buildFrameDescriptor } from "../frame-descriptor";
import {
	getShaderWarmupStatus,
	isShaderReady,
	registerCompositorDevice,
	unregisterCompositorDevice,
	warmShader,
	whenShadersReady,
	type GpuDevice,
} from "../pipeline-warmup";
import {
	ensureShaderRegistered,
	resetShaderRegistrationState,
} from "../shader-registration";
import {
	IncompleteRenderError,
	type FrameDescriptor,
	type LayerDescriptor,
	type TextureUploadDescriptor,
} from "../types";
import { registerItemShaders } from "../wasm-compositor";
import { resolveRenderTree } from "../../resolve";

beforeAll(async () => {
	await installOpenCutWasm();
});

function makeLayer(
	textureId: string,
	effectPassGroups: EffectPass[][] = [],
	afterMaskPassGroups?: EffectPass[][],
): LayerDescriptor {
	return {
		textureId,
		transform: { centerX: 960, centerY: 540, width: 1920, height: 1080, rotationDegrees: 0, flipX: false, flipY: false },
		opacity: 1,
		blendMode: "normal",
		effectPassGroups,
		mask: null,
		...(afterMaskPassGroups ? { afterMaskPassGroups } : {}),
	};
}

describe("FX-09: post-mask shadow passes and aux textures on both transition inputs", () => {
	test("registers shadow shaders and collects aux textures on both from and to transition inputs and nested sceneTransitions", () => {
		const shadowCastPass: EffectPass = {
			shader: "studio.shadow.cast",
			uniforms: { u_params: [1] },
			textures: ["aux:shadow-lut-cast"],
		};
		const shadowCompositePass: EffectPass = {
			shader: "studio.shadow.composite",
			uniforms: { u_params: [1] },
			textures: ["aux:shadow-lut-comp"],
		};

		registerAuxTextureProvider((id) => {
			if (id.startsWith("aux:shadow-lut-")) {
				return {
					kind: "rendered",
					id,
					contentHash: id,
					width: 4,
					height: 4,
					draw: () => {},
				};
			}
			return null;
		});

		const fromLayer = makeLayer(
			"from:source",
			[[{ shader: "pre.from", uniforms: {} }]],
			[[shadowCastPass, shadowCompositePass]],
		);
		const toLayer = makeLayer(
			"to:source",
			[[{ shader: "pre.to", uniforms: {} }]],
			[[shadowCastPass, shadowCompositePass]],
		);

		const items: FrameDescriptor["items"] = [
			{
				type: "transition",
				from: fromLayer,
				to: toLayer,
				effectPassGroups: [[{ shader: "studio.transition.dissolve", uniforms: { u_progress: 0.5 } }]],
				blendMode: "normal",
			},
			{
				type: "sceneTransition",
				from: [],
				to: [
					{
						type: "transition",
						from: null, // missing side must not suppress the present side
						to: makeLayer("nested-to:source", [], [[shadowCastPass, shadowCompositePass]]),
						effectPassGroups: [[{ shader: "studio.transition.dissolve", uniforms: { u_progress: 0.5 } }]],
						blendMode: "normal",
					},
				],
				effectPassGroups: [[{ shader: "studio.transition.dissolve", uniforms: { u_progress: 0.5 } }]],
			},
		];

		const registeredOrder: string[] = [];
		registerItemShaders(items, {
			strict: false,
			register: (id) => {
				registeredOrder.push(id);
				return true;
			},
		});

		// Both from and to must register pre-mask then post-mask shadow passes in order
		expect(registeredOrder).toEqual([
			"pre.from",
			"studio.shadow.cast",
			"studio.shadow.composite",
			"pre.to",
			"studio.shadow.cast",
			"studio.shadow.composite",
			"studio.transition.dissolve",
			"studio.shadow.cast",
			"studio.shadow.composite",
			"studio.transition.dissolve",
			"studio.transition.dissolve",
		]);

		const textures = new Map<string, TextureUploadDescriptor>();
		const missing = collectAuxTextures({ items, textures, canvas: { width: 1920, height: 1080 } });
		expect(missing).toEqual([]);
		expect(textures.has("aux:shadow-lut-cast")).toBe(true);
		expect(textures.has("aux:shadow-lut-comp")).toBe(true);
	});
});

describe("FX-10: block incomplete final renders when an active pass cannot run", () => {
	test("equal-length corrected shader registers cleanly after an earlier compile rejection", () => {
		resetShaderRegistrationState();
		const id = "test.fx10.equalLength";
		const broken = "fn effect(uv: vec2f) -> vec4f { return vec4f(1, 0, 0, 1); /* A */ }";
		const fixed_ = "fn effect(uv: vec2f) -> vec4f { return src(uv) * 1.00000; /* B */ }";
		expect(broken.length).toBe(fixed_.length);

		// Invalid WGSL (vec4f with int literals or bad return)
		const badWgsl = "fn effect(uv: vec2f) -> vec4f { return 123456; }";
		const okWgsl = "fn effect(uv: vec2f) -> vec4f { return src(uv); }";
		// Pad to exact identical length
		const badPadded = badWgsl.padEnd(64, " ");
		const okPadded = okWgsl.padEnd(64, " ");
		expect(badPadded.length).toBe(okPadded.length);

		defineShaderSource({ id, wgsl: badPadded });
		expect(ensureShaderRegistered(id)).toBe(false);

		// Strict registration rejects failed active shader
		expect(() =>
			registerItemShaders(
				[{ type: "sceneEffect", effectPassGroups: [[{ shader: id, uniforms: {} }]] }],
				{ strict: true },
			),
		).toThrow(IncompleteRenderError);

		// Same-length fixed source MUST compile and succeed!
		defineShaderSource({ id, wgsl: okPadded });
		expect(ensureShaderRegistered(id)).toBe(true);
	});

	test("strict resolve blocks enabled unavailable effect and allows disabled unavailable effect", async () => {
		const fakeCanvas = { width: 100, height: 100 } as unknown as OffscreenCanvas;
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				getFrameAt: async () => ({ canvas: fakeCanvas, timestamp: 0, duration: 1 / 30 }),
				shownFrame: () => ({ canvas: fakeCanvas, timestamp: 0, duration: 1 / 30 }),
			},
		} as unknown as CanvasRenderer;

		const disabledRoot = new RootNode({ duration: 120_000 });
		disabledRoot.add(
			new VideoNode({
				mediaId: "m1",
				elementId: "clip-1",
				url: "blob:m1",
				file: new File(["a"], "a.mp4"),
				timeOffset: 0,
				duration: 120_000,
				trimStart: 0,
				trimEnd: 0,
				transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
				opacity: 1,
				effects: [{ id: "e1", type: "nonexistent.fx.v99", enabled: false, params: {} }],
			}),
		);
		// Disabled unavailable effect does NOT block strict render
		const resDisabled = await resolveRenderTree({ node: disabledRoot, renderer, time: 0, strict: true });
		expect(resDisabled.issues).toEqual([]);

		const enabledRoot = new RootNode({ duration: 120_000 });
		enabledRoot.add(
			new VideoNode({
				mediaId: "m1",
				elementId: "clip-1",
				url: "blob:m1",
				file: new File(["a"], "a.mp4"),
				timeOffset: 0,
				duration: 120_000,
				trimStart: 0,
				trimEnd: 0,
				transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
				opacity: 1,
				effects: [{ id: "e2", type: "nonexistent.fx.v99", enabled: true, params: {} }],
			}),
		);
		// Preview keeps degraded frame visible and reports one actionable issue
		const previewRes = await resolveRenderTree({ node: enabledRoot, renderer, time: 0, strict: false });
		expect(previewRes.issues).toHaveLength(1);
		expect(previewRes.issues[0]).toMatchObject({
			kind: "missing-effect",
			effectType: "nonexistent.fx.v99",
			effectId: "e2",
			clipId: "clip-1",
		});

		// Strict / final render throws IncompleteRenderError
		await expect(
			resolveRenderTree({ node: enabledRoot, renderer, time: 0, strict: true }),
		).rejects.toThrow(IncompleteRenderError);
	});

	test("missing required auxiliary texture throws IncompleteRenderError in strict buildFrameDescriptor", async () => {
		const root = new RootNode({ duration: 120_000 });
		const layerNode = new VideoNode({
			mediaId: "m1",
			url: "blob:m1",
			file: new File(["a"], "a.mp4"),
			timeOffset: 0,
			duration: 120_000,
			trimStart: 0,
			trimEnd: 0,
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
		});
		layerNode.resolved = {
			localTime: 0,
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
			effectPasses: [[{ shader: "gaussian-blur", uniforms: {}, textures: ["lut:custom:missing-digest"] }]],
			source: { width: 100, height: 100 } as unknown as OffscreenCanvas,
			sourceWidth: 100,
			sourceHeight: 100,
		};
		root.add(layerNode);

		const renderer = { width: 1920, height: 1080 } as unknown as CanvasRenderer;
		await expect(buildFrameDescriptor({ node: root, renderer, strict: true })).rejects.toThrow(
			IncompleteRenderError,
		);
	});
});

describe("PERF-06: per-device shader readiness tracking", () => {
	function createFakeDevice(opts: { fail?: boolean } = {}) {
		let compiles = 0;
		const resolvers: Array<() => void> = [];
		let loseDevice!: () => void;
		const lost = new Promise<void>((r) => {
			loseDevice = r;
		});
		const device: GpuDevice = {
			createShaderModule: () => ({}),
			createBindGroupLayout: () => ({}),
			createPipelineLayout: () => ({}),
			createRenderPipelineAsync: () => {
				compiles += 1;
				if (opts.fail) {
					return Promise.reject(new Error("WGSL validation error"));
				}
				return new Promise<void>((resolve) => resolvers.push(resolve));
			},
			lost,
		};
		return {
			device,
			getCompiles: () => compiles,
			flush: async () => {
				for (const r of resolvers.splice(0)) r();
				await new Promise((r) => setTimeout(r, 0));
			},
			lose: async () => {
				loseDevice();
				await new Promise((r) => setTimeout(r, 0));
			},
		};
	}

	test("two devices each compile once, 10 concurrent requests on B share one promise, replacing B with C compiles fresh", async () => {
		const id = "test.perf06.shader";
		defineShaderSource({ id, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv); }" });

		const devA = createFakeDevice();
		const devB = createFakeDevice();
		const devC = createFakeDevice();

		const offA = registerCompositorDevice(devA.device);
		expect(isShaderReady(id, devA.device)).toBe(false);
		const pA = warmShader(id, devA.device);
		await devA.flush();
		await pA;
		expect(devA.getCompiles()).toBe(1);
		expect(isShaderReady(id, devA.device)).toBe(true);

		// Device B is NOT ready just because A compiled the shader
		const offB = registerCompositorDevice(devB.device);
		expect(isShaderReady(id, devB.device)).toBe(false);

		// Ten simultaneous requests on B reuse ONE compile promise
		const tenPromises = Array.from({ length: 10 }, () => warmShader(id, devB.device));
		expect(devB.getCompiles()).toBe(1);
		for (const p of tenPromises) {
			expect(p).toBe(tenPromises[0]);
		}
		await devB.flush();
		await Promise.all(tenPromises);
		expect(isShaderReady(id, devB.device)).toBe(true);

		// Simulate device B loss and replacement with C -> C requires a fresh compile
		await devB.lose();
		const offC = registerCompositorDevice(devC.device);
		expect(isShaderReady(id, devC.device)).toBe(false);
		const pC = warmShader(id, devC.device);
		expect(devC.getCompiles()).toBe(1);
		await devC.flush();
		await pC;
		expect(isShaderReady(id, devC.device)).toBe(true);

		offA();
		offB();
		offC();
	});

	test("rejected compile settles waiters with failed outcome (not ready) and triggers no retry loop", async () => {
		const id = "test.perf06.badShader";
		defineShaderSource({ id, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv) * 0.25; }" });

		const badDev = createFakeDevice({ fail: true });
		const off = registerCompositorDevice(badDev.device);

		const outcomes = await whenShadersReady([id], badDev.device);
		expect(outcomes).toHaveLength(1);
		expect(outcomes[0].state).toBe("failed");
		expect(isShaderReady(id, badDev.device)).toBe(false);
		expect(getShaderWarmupStatus(id, badDev.device).state).toBe("failed");
		expect(badDev.getCompiles()).toBe(1);

		// Subsequent warmup calls for unchanged source do not spin a retry loop
		const second = await warmShader(id, badDev.device);
		expect(second.state).toBe("failed");
		expect(badDev.getCompiles()).toBe(1);

		off();
		unregisterCompositorDevice(badDev.device);
	});
});
