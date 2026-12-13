import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mediaTime } from "@/wasm";
import { effectsRegistry } from "@/effects";
import { registerDefaultEffects } from "@/effects/definitions";
import { defineShaderSource } from "@/effects/shader-sources";
import type { EffectDefinition } from "@/effects/types";
import { PreviewRenderIssuesNotice } from "@/preview/components/render-issues-notice";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import {
	type GpuDevice,
	MAX_SHADER_COMPILE_RETRIES,
	onShaderReady,
	unregisterCompositorDevice,
	warmShader,
} from "@/services/renderer/compositor/pipeline-warmup";
import type { FrameDescriptor, RenderIssue } from "@/services/renderer/compositor/types";
import { wasmCompositor } from "@/services/renderer/compositor/wasm-compositor";
import { PreviewFrameScheduler } from "@/services/renderer/preview-scheduler";
import { buildScene } from "@/services/renderer/scene-builder";
import { videoCache as sharedVideoCache } from "@/services/video-cache/service";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks } from "@/timeline/types";

const DURATION = mediaTime({ ticks: 120_000 });

function createControllableDevice(behavior: (attempt: number) => "resolve" | "reject") {
	let loseDevice!: () => void;
	const lost = new Promise<void>((resolve) => {
		loseDevice = resolve;
	});
	let compiles = 0;

	const device: GpuDevice = {
		createShaderModule: () => ({}),
		createBindGroupLayout: () => ({}),
		createPipelineLayout: () => ({}),
		createRenderPipelineAsync: () => {
			compiles += 1;
			const outcome = behavior(compiles);
			if (outcome === "reject") {
				return Promise.reject(new Error(`GPU compile failed on attempt #${compiles}`));
			}
			return Promise.resolve({});
		},
		lost,
	};

	return {
		device,
		getCompiles: () => compiles,
		lose: async () => {
			loseDevice();
			await new Promise((r) => setTimeout(r, 0));
		},
	};
}

function makeTestEffect(type: string, shader: string): EffectDefinition {
	return {
		type,
		name: "RF05 Synthetic Effect",
		keywords: [],
		category: "Test",
		params: [],
		renderer: {
			passes: [],
			buildPasses: () => [{ shader, uniforms: { u_time: 0 } }],
		},
	};
}

function makeSceneForEffect(effectType: string) {
	const media: MediaAsset = {
		id: "rf05-media",
		name: "clip.mp4",
		type: "video",
		file: new File([new Uint8Array([0, 0, 0, 1])], "clip.mp4", { type: "video/mp4" }),
		url: "blob:rf05-media",
		width: 64,
		height: 64,
		duration: 1,
		fps: 30,
	} as unknown as MediaAsset;

	const tracks = {
		main: {
			id: "main-track",
			name: "Main",
			type: "video",
			muted: false,
			hidden: false,
			isMain: true,
			elements: [
				{
					id: "clip-rf05",
					type: "video",
					name: "Clip RF05",
					mediaId: "rf05-media",
					startTime: mediaTime({ ticks: 0 }),
					duration: DURATION,
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					effects: [{ id: "fx-rf05-1", type: effectType, enabled: true, params: {} }],
				},
			],
		},
		overlay: [],
		audio: [],
	} as unknown as SceneTracks;

	return buildScene({
		tracks,
		mediaAssets: [media],
		duration: DURATION,
		canvasSize: { width: 64, height: 64 },
		background: { type: "color", color: "#000000" },
		isPreview: true,
	});
}

describe("RF-05: shader compile failure preview visibility, non-caching of degraded frames, and bounded retry", () => {
	const cleanups: Array<() => void> = [];
	const spies: Array<{ mockRestore(): void }> = [];

	beforeEach(() => {
		registerDefaultEffects();
	});

	afterEach(() => {
		for (const spy of spies.splice(0)) spy.mockRestore();
		for (const fn of cleanups.splice(0)) fn();
		wasmCompositor.clearOwnerDevice();
	});

	function stubSharedVideoCache() {
		spies.push(
			spyOn(sharedVideoCache, "getFrameAt").mockResolvedValue({
				canvas: { width: 64, height: 64 } as unknown as OffscreenCanvas,
				timestamp: 0,
				duration: 1 / 30,
			}),
		);
		spies.push(spyOn(sharedVideoCache, "shownFrame").mockReturnValue(null));
	}

	test("failed shader compile surfaces clip/effect warning, does NOT cache degraded frame, and recovers on explicit bounded Retry", async () => {
		const effectType = "test.rf05.transient";
		const shaderId = "test.rf05.transient.shader";
		defineShaderSource({ id: shaderId, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv); }" });
		if (!effectsRegistry.has(effectType)) {
			effectsRegistry.register({ key: effectType, definition: makeTestEffect(effectType, shaderId) });
		}

		// Fails initial compile (#1) and first Retry (#2), succeeds on second Retry (#3)
		const gpu = createControllableDevice((attempt) => (attempt < 3 ? "reject" : "resolve"));
		cleanups.push(() => unregisterCompositorDevice(gpu.device));
		wasmCompositor.setOwnerDevice(gpu.device);

		// Pre-settle initial compile failure (simulating warmup failure)
		const initialOutcome = await warmShader(shaderId, gpu.device);
		expect(initialOutcome.state).toBe("failed");
		expect(gpu.getCompiles()).toBe(1);

		const renderedFrames: FrameDescriptor[] = [];
		const wasmBackend = (wasmCompositor as unknown as { backend: { renderFrame?: (f: FrameDescriptor) => void; registerShader?: (id: string) => boolean } }).backend;
		const prevBackend = { ...wasmBackend };
		wasmBackend.renderFrame = (frame) => renderedFrames.push(frame);
		wasmBackend.registerShader = () => true;
		cleanups.push(() => {
			wasmBackend.renderFrame = prevBackend.renderFrame;
			wasmBackend.registerShader = prevBackend.registerShader;
		});

		stubSharedVideoCache();
		spies.push(spyOn(wasmCompositor, "ensureInitialized").mockImplementation(() => {}));
		spies.push(spyOn(wasmCompositor, "syncTextures").mockImplementation(() => {}));

		const scene = makeSceneForEffect(effectType);
		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
		});

		let presentedIssues: RenderIssue[] = [];
		let presentedDegraded = false;
		let rafQueue: Array<() => void> = [];
		const flushRaf = async () => {
			for (const cb of rafQueue.splice(0)) cb();
			await new Promise((r) => setTimeout(r, 15));
		};

		const scheduler = new PreviewFrameScheduler({
			getRenderer: () => renderer,
			getSnapshot: () => ({
				scene,
				time: 0,
				frame: 0,
				playing: false,
				scrubbing: false,
			}),
			onCompositorAvailable: () => () => {},
			onPresented: (_snap, info) => {
				presentedIssues = [...info.issues];
				presentedDegraded = info.degraded;
			},
			onRetryShaderFailures: () => {
				renderer.retryFailedShaders();
			},
			isLastFrameIncomplete: () => wasmCompositor.lastFrameIncomplete,
			isWarmingShaders: () => false,
			requestFrame: (cb) => {
				rafQueue.push(cb);
				return rafQueue.length;
			},
			cancelFrame: () => {},
		});
		cleanups.push(() => scheduler.dispose());
		cleanups.push(
			onShaderReady((event) => {
				if (event.device === wasmCompositor.getOwnerDevice()) {
					scheduler.onShaderReady();
				}
			}),
		);

		// 1. First render sees the failed shader
		scheduler.tickNow();
		await new Promise((r) => setTimeout(r, 15));

		expect(presentedDegraded).toBe(true);
		expect(presentedIssues).toHaveLength(1);
		expect(presentedIssues[0]).toMatchObject({
			kind: "shader-compile-failed",
			shader: shaderId,
			effectType,
			effectId: "fx-rf05-1",
			clipId: "clip-rf05",
		});
		// Degraded frame MUST NOT be cached as a clean presentedKey
		expect(scheduler.getPresentedKey()).toBeNull();
		// No infinite auto-retry loop
		expect(scheduler.getMetrics().renderAttempts).toBe(1);
		expect(gpu.getCompiles()).toBe(1);
		// Pass was dropped in degraded preview
		const firstLayer = renderedFrames[0].items.find((i) => i.type === "layer" && i.textureId.endsWith(":source"));
		expect(firstLayer?.type === "layer" ? firstLayer.effectPassGroups : null).toEqual([]);

		// PreviewRenderIssuesNotice renders actionable warning + Retry button
		const retryState0 = renderer.getFailedShaderRetryState([shaderId]);
		expect(retryState0).toEqual({ canRetry: true, attemptsUsed: 0, maxRetries: MAX_SHADER_COMPILE_RETRIES });
		const html0 = renderToStaticMarkup(
			PreviewRenderIssuesNotice({
				issues: presentedIssues,
				onRetry: () => scheduler.retryShaderFailures(),
				canRetry: retryState0.canRetry,
				retryAttempts: retryState0.attemptsUsed,
				maxRetries: retryState0.maxRetries,
			}),
		);
		expect(html0).toContain('data-issue-kind="shader-compile-failed"');
		expect(html0).toContain('data-degraded-preview="true"');
		expect(html0).toContain("data-preview-retry-shader");
		expect(html0).toContain("clip-rf05");
		expect(html0).toContain(shaderId);

		// 2. Explicit Retry #1 -> still fails on attempt #2
		scheduler.retryShaderFailures();
		await flushRaf();
		await flushRaf();
		expect(gpu.getCompiles()).toBe(2);
		expect(presentedDegraded).toBe(true);
		expect(scheduler.getPresentedKey()).toBeNull();
		expect(renderer.getFailedShaderRetryState([shaderId])).toEqual({
			canRetry: true,
			attemptsUsed: 1,
			maxRetries: MAX_SHADER_COMPILE_RETRIES,
		});

		// 3. Explicit Retry #2 -> succeeds on attempt #3, restores effect pass, clears warning, caches clean key!
		scheduler.retryShaderFailures();
		await flushRaf();
		await flushRaf();
		expect(gpu.getCompiles()).toBe(3);
		expect(presentedDegraded).toBe(false);
		expect(presentedIssues).toEqual([]);
		expect(scheduler.getPresentedKey()).not.toBeNull();
		const lastFrame = renderedFrames[renderedFrames.length - 1];
		const restoredLayer = lastFrame.items.find((i) => i.type === "layer" && i.textureId.endsWith(":source"));
		expect(restoredLayer?.type === "layer" ? restoredLayer.effectPassGroups.length : 0).toBe(1);
	});

	test("permanent compile failure stops retrying at bounded cap and recovers cleanly once shader source is fixed", async () => {
		const effectType = "test.rf05.permanent";
		const shaderId = "test.rf05.permanent.shader";
		let allowCompile = false;
		defineShaderSource({ id: shaderId, wgsl: "fn effect(uv: vec2f) -> vec4f { return broken_v1(uv); }" });
		if (!effectsRegistry.has(effectType)) {
			effectsRegistry.register({ key: effectType, definition: makeTestEffect(effectType, shaderId) });
		}

		const gpu = createControllableDevice(() => (allowCompile ? "resolve" : "reject"));
		cleanups.push(() => unregisterCompositorDevice(gpu.device));
		wasmCompositor.setOwnerDevice(gpu.device);

		await warmShader(shaderId, gpu.device);
		expect(gpu.getCompiles()).toBe(1);

		const wasmBackend = (wasmCompositor as unknown as { backend: { renderFrame?: (f: FrameDescriptor) => void; registerShader?: (id: string) => boolean } }).backend;
		const prevBackend = { ...wasmBackend };
		const frames: FrameDescriptor[] = [];
		wasmBackend.renderFrame = (f) => frames.push(f);
		wasmBackend.registerShader = () => true;
		cleanups.push(() => {
			wasmBackend.renderFrame = prevBackend.renderFrame;
			wasmBackend.registerShader = prevBackend.registerShader;
		});
		stubSharedVideoCache();
		spies.push(spyOn(wasmCompositor, "ensureInitialized").mockImplementation(() => {}));
		spies.push(spyOn(wasmCompositor, "syncTextures").mockImplementation(() => {}));

		const scene = makeSceneForEffect(effectType);
		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
		});

		await renderer.render({ node: scene, time: 0, complete: false });
		expect(renderer.lastFrameIssues[0]?.kind).toBe("shader-compile-failed");

		// Exhaust bounded retries (MAX_SHADER_COMPILE_RETRIES = 3)
		for (let i = 1; i <= MAX_SHADER_COMPILE_RETRIES; i++) {
			const res = renderer.retryFailedShaders([shaderId]);
			expect(res.retried).toEqual([shaderId]);
			expect(res.exhausted).toEqual([]);
			await new Promise((r) => setTimeout(r, 10));
			expect(gpu.getCompiles()).toBe(1 + i);
		}

		// Further retries for the exact same broken source MUST be refused (no infinite retry)
		const stateExhausted = renderer.getFailedShaderRetryState([shaderId]);
		expect(stateExhausted.canRetry).toBe(false);
		expect(stateExhausted.attemptsUsed).toBe(MAX_SHADER_COMPILE_RETRIES);
		const refused = renderer.retryFailedShaders([shaderId]);
		expect(refused.retried).toEqual([]);
		expect(refused.exhausted).toEqual([shaderId]);
		expect(gpu.getCompiles()).toBe(1 + MAX_SHADER_COMPILE_RETRIES);

		// Notice renders exhausted hint instead of Retry button
		const exhaustedHtml = renderToStaticMarkup(
			PreviewRenderIssuesNotice({
				issues: renderer.lastFrameIssues,
				onRetry: () => {},
				canRetry: stateExhausted.canRetry,
				retryAttempts: stateExhausted.attemptsUsed,
				maxRetries: stateExhausted.maxRetries,
			}),
		);
		expect(exhaustedHtml).not.toContain("data-preview-retry-shader");
		expect(exhaustedHtml).toContain("data-preview-retry-exhausted");

		// Fixing shader source resets failure & recovers the effect cleanly
		allowCompile = true;
		defineShaderSource({ id: shaderId, wgsl: "fn effect(uv: vec2f) -> vec4f { return src(uv) * 0.8; }" });
		const fixedOutcome = await warmShader(shaderId, gpu.device);
		expect(fixedOutcome.state).toBe("ready");

		await renderer.render({ node: scene, time: 0, complete: false });
		expect(renderer.lastFrameIssues).toEqual([]);
		const recoveredLayer = frames[frames.length - 1].items.find(
			(i) => i.type === "layer" && i.textureId.endsWith(":source"),
		);
		expect(recoveredLayer?.type === "layer" ? recoveredLayer.effectPassGroups.length : 0).toBe(1);
	});
});
