import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mediaTime } from "@/wasm";
import { EditorCore } from "@/core";
import { registerDefaultEffects } from "@/effects/definitions";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import { buildCube, encodeCube } from "@/effects/luts/cube";
import {
	DEFAULT_CUSTOM_CUBE_BYTE_BUDGET,
	DEFAULT_CUSTOM_CUBE_MAX_ENTRIES,
	customLutTextureId,
	getLutCacheStats,
	getLutStrip,
	releaseUnpinnedCustomLuts,
	resetLutCacheStatsForTest,
	setCustomLutBudgetBytes,
} from "@/effects/luts/looks";
import { relieveMemory } from "@/platform/memory-pressure";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildFrameDescriptor } from "@/services/renderer/compositor/frame-descriptor";
import type { RenderedTextureDescriptor, TextureUploadDescriptor } from "@/services/renderer/compositor/types";
import { wasmCompositor } from "@/services/renderer/compositor/wasm-compositor";
import { resolveRenderTree } from "@/services/renderer/resolve";
import { buildScene } from "@/services/renderer/scene-builder";
import type { VideoCache } from "@/services/video-cache/service";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks } from "@/timeline/types";
import { buildDefaultScene } from "@/timeline/scenes";

const DURATION = mediaTime({ ticks: 120_000 });

function makeUniqueCubeEncoded(index: number): string {
	const data = new Float32Array(33 * 33 * 33 * 3);
	data[0] = (index & 0xff) / 255;
	data[1] = ((index >> 8) & 0xff) / 255;
	data[2] = 1;
	data[data.length - 1] = ((index * 37) & 0xff) / 255;
	return encodeCube({ size: 33, data });
}

function captureStripPixels(descriptor: RenderedTextureDescriptor): Uint8ClampedArray {
	let captured: Uint8ClampedArray | null = null;
	const hadImageData = Object.prototype.hasOwnProperty.call(globalThis, "ImageData");
	const prevImageData = (globalThis as Record<string, unknown>).ImageData;
	if (typeof globalThis.ImageData === "undefined") {
		(globalThis as Record<string, unknown>).ImageData = class PolyfillImageData {
			readonly data: Uint8ClampedArray;
			readonly width: number;
			readonly height: number;
			constructor(data: Uint8ClampedArray, width: number, height: number) {
				this.data = data;
				this.width = width;
				this.height = height;
			}
		};
	}
	try {
		const fakeCtx = {
			putImageData(imageData: ImageData) {
				captured = new Uint8ClampedArray(imageData.data);
			},
		} as unknown as OffscreenCanvasRenderingContext2D;
		descriptor.draw(fakeCtx);
		if (!captured) throw new Error(`Texture ${descriptor.id} draw did not write ImageData`);
		return captured;
	} finally {
		if (hadImageData) (globalThis as Record<string, unknown>).ImageData = prevImageData;
		else delete (globalThis as Record<string, unknown>).ImageData;
	}
}

function makeMediaAsset(): MediaAsset {
	return {
		id: "rf03-media",
		name: "clip.mp4",
		type: "video",
		file: new File([new Uint8Array([0, 0, 0, 1])], "clip.mp4", { type: "video/mp4" }),
		url: "blob:rf03-media",
		width: 64,
		height: 64,
		duration: 1,
		fps: 30,
	} as unknown as MediaAsset;
}

function makeTracksWithAdjustmentLuts(encodedLuts: string[]): SceneTracks {
	const overlay = encodedLuts.map((lutData, i) => ({
		id: `adj-track-${i}`,
		name: `LUT ${i}`,
		type: "video" as const,
		muted: false,
		hidden: false,
		elements: [
			i % 2 === 0
				? {
						id: `adj-color-${i}`,
						type: "effect" as const,
						name: `Color LUT ${i}`,
						effectType: COLOR_EFFECT_TYPE,
						startTime: mediaTime({ ticks: 0 }),
						duration: DURATION,
						trimStart: mediaTime({ ticks: 0 }),
						trimEnd: mediaTime({ ticks: 0 }),
						params: { look: "custom", lutData, lutName: `lut-${i}.cube` },
						enabled: true,
					}
				: {
						id: `adj-grade-${i}`,
						type: "effect" as const,
						name: `Grade LUT ${i}`,
						effectType: GRADE_EFFECT_TYPE,
						startTime: mediaTime({ ticks: 0 }),
						duration: DURATION,
						trimStart: mediaTime({ ticks: 0 }),
						trimEnd: mediaTime({ ticks: 0 }),
						params: { lut: "custom", lutData, lutName: `lut-${i}.cube`, mix: 100 },
						enabled: true,
					},
		],
	}));

	return {
		main: {
			id: "main-track",
			name: "Main",
			type: "video",
			muted: false,
			hidden: false,
			isMain: true,
			elements: [
				{
					id: "clip-1",
					type: "video",
					name: "Clip 1",
					mediaId: "rf03-media",
					startTime: mediaTime({ ticks: 0 }),
					duration: DURATION,
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					effects: [],
				},
			],
		},
		overlay,
		audio: [],
	} as unknown as SceneTracks;
}

function makeFakeVideoCache(onGetFrame?: () => Promise<void> | void): VideoCache {
	return {
		getFrameAt: async () => {
			if (onGetFrame) await onGetFrame();
			return { canvas: { width: 64, height: 64 }, timestamp: 0, duration: 1 / 30 };
		},
		shownFrame: () => null,
		setMaxDecodeSize: () => false,
	} as unknown as VideoCache;
}

describe("RF-03: LUT frame leasing, eviction-safe rehydration, 128^3 budget, and project lifecycle", () => {
	const spies: Array<{ mockRestore(): void }> = [];

	beforeEach(() => {
		registerDefaultEffects();
		setCustomLutBudgetBytes(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
		releaseUnpinnedCustomLuts();
		resetLutCacheStatsForTest();
	});

	afterEach(() => {
		for (const spy of spies.splice(0)) spy.mockRestore();
		setCustomLutBudgetBytes(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
		releaseUnpinnedCustomLuts();
		EditorCore.reset();
	});

	test("35 simultaneous active custom LUTs in one production CanvasRenderer.render() are pinned through GPU upload and released cleanly after draw", async () => {
		const encodedLuts = Array.from({ length: 35 }, (_, i) => makeUniqueCubeEncoded(i + 1));
		const scene = buildScene({
			tracks: makeTracksWithAdjustmentLuts(encodedLuts),
			mediaAssets: [makeMediaAsset()],
			duration: DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});

		let pinnedDuringSync = 0;
		let uploadedLutTextures: RenderedTextureDescriptor[] = [];

		spies.push(spyOn(wasmCompositor, "ensureInitialized").mockImplementation(() => {}));
		spies.push(
			spyOn(wasmCompositor, "syncTextures").mockImplementation((textures: TextureUploadDescriptor[]) => {
				pinnedDuringSync = getLutCacheStats().pinnedCount;
				uploadedLutTextures = textures.filter(
					(t): t is RenderedTextureDescriptor => t.kind === "rendered" && t.id.startsWith("lut:custom:"),
				);
				// Exercise every uploaded LUT texture draw while pinned
				for (const tex of uploadedLutTextures) {
					const pixels = captureStripPixels(tex);
					expect(pixels.length).toBe(33 * 33 * 33 * 4);
				}
			}),
		);
		spies.push(spyOn(wasmCompositor, "render").mockImplementation(() => {}));

		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
			videoCache: makeFakeVideoCache(),
		});

		const drawn = await renderer.render({ node: scene, time: 0, complete: true });
		expect(drawn).toBe(true);
		expect(renderer.lastFrameIssues).toEqual([]);
		// Production frame lease pinned all 35 unique LUTs through GPU texture sync
		expect(pinnedDuringSync).toBe(35);
		expect(uploadedLutTextures.length).toBe(35);

		// After draw finishes, all frame pins are released and LRU trims unpinned cache back to max entries
		const afterDraw = getLutCacheStats();
		expect(afterDraw.pinnedCount).toBe(0);
		expect(afterDraw.customCubeCount).toBeLessThanOrEqual(DEFAULT_CUSTOM_CUBE_MAX_ENTRIES);
		expect(afterDraw.customCubeBytes).toBeLessThanOrEqual(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);
	});

	test("memory pressure firing mid-frame during CanvasRenderer.render() does not drop active LUTs and drains to zero once draw finishes", async () => {
		const encodedLuts = Array.from({ length: 4 }, (_, i) => makeUniqueCubeEncoded(100 + i));
		const scene = buildScene({
			tracks: makeTracksWithAdjustmentLuts(encodedLuts),
			mediaAssets: [makeMediaAsset()],
			duration: DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});

		let syncedLutCount = 0;
		let pinnedDuringRender = 0;

		spies.push(spyOn(wasmCompositor, "ensureInitialized").mockImplementation(() => {}));
		spies.push(
			spyOn(wasmCompositor, "syncTextures").mockImplementation((textures: TextureUploadDescriptor[]) => {
				// Inject memory pressure right before GPU sync consumes the strips
				relieveMemory();
				const lutTex = textures.filter(
					(t): t is RenderedTextureDescriptor => t.kind === "rendered" && t.id.startsWith("lut:custom:"),
				);
				syncedLutCount = lutTex.length;
				for (const tex of lutTex) {
					expect(captureStripPixels(tex).length).toBe(33 * 33 * 33 * 4);
				}
			}),
		);
		spies.push(
			spyOn(wasmCompositor, "render").mockImplementation(() => {
				pinnedDuringRender = getLutCacheStats().pinnedCount;
			}),
		);

		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
			videoCache: makeFakeVideoCache(() => {
				// Also trigger memory pressure asynchronously during resolveRenderTree
				relieveMemory();
			}),
		});

		const ok = await renderer.render({ node: scene, time: 0, complete: true });
		expect(ok).toBe(true);
		expect(renderer.lastFrameIssues).toEqual([]);
		expect(syncedLutCount).toBe(4);
		expect(pinnedDuringRender).toBe(4);

		// Deferred pressure release must reclaim all bytes once the frame lease ends
		const after = getLutCacheStats();
		expect(after.pinnedCount).toBe(0);
		expect(after.customCubeCount).toBe(0);
		expect(after.customCubeBytes).toBe(0);
		expect(after.stripCount).toBe(0);
		expect(after.stripBytes).toBe(0);
	});

	test("static pass cache hit survives intervening memory pressure without missing LUTs and unwinds pins on compositor error", async () => {
		const swapEncoded = encodeCube(buildCube((r, g, b) => [b, g, r], 33));
		const scene = buildScene({
			tracks: makeTracksWithAdjustmentLuts([swapEncoded]),
			mediaAssets: [makeMediaAsset()],
			duration: DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});

		let shouldThrow = false;
		let capturedPixels: Uint8ClampedArray | null = null;

		spies.push(spyOn(wasmCompositor, "ensureInitialized").mockImplementation(() => {}));
		spies.push(
			spyOn(wasmCompositor, "syncTextures").mockImplementation((textures: TextureUploadDescriptor[]) => {
				if (shouldThrow) throw new Error("synthetic GPU upload failure");
				const lutTex = textures.find(
					(t): t is RenderedTextureDescriptor => t.kind === "rendered" && t.id.startsWith("lut:custom:"),
				);
				if (lutTex) capturedPixels = captureStripPixels(lutTex);
			}),
		);
		spies.push(spyOn(wasmCompositor, "render").mockImplementation(() => {}));

		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
			videoCache: makeFakeVideoCache(),
		});

		// Frame 1 populates staticPasses cache for studio.color
		expect(await renderer.render({ node: scene, time: 0, complete: true })).toBe(true);
		expect(capturedPixels).not.toBeNull();
		const redCornerOffset = (0 * 33 * 33 + 0 * 33 + 32) * 4;
		expect([
			capturedPixels![redCornerOffset],
			capturedPixels![redCornerOffset + 1],
			capturedPixels![redCornerOffset + 2],
		]).toEqual([0, 0, 255]);

		// Evict everything between frames
		relieveMemory();
		expect(getLutCacheStats().customCubeCount).toBe(0);

		// Frame 2 hits staticPasses cache and MUST rehydrate + pin cleanly
		capturedPixels = null;
		expect(await renderer.render({ node: scene, time: 0, complete: true })).toBe(true);
		expect(renderer.lastFrameIssues).toEqual([]);
		expect(capturedPixels).not.toBeNull();
		expect([
			capturedPixels![redCornerOffset],
			capturedPixels![redCornerOffset + 1],
			capturedPixels![redCornerOffset + 2],
		]).toEqual([0, 0, 255]);
		expect(getLutCacheStats().pinnedCount).toBe(0);

		// Error unwind must never leak pins
		shouldThrow = true;
		await expect(renderer.render({ node: scene, time: 0, complete: true })).rejects.toThrow(
			"synthetic GPU upload failure",
		);
		expect(getLutCacheStats().pinnedCount).toBe(0);
	});

	test("128^3 custom LUT payload fits budget via 33^3 resampling, preserves swap colors, and passes strict export", async () => {
		const cube128 = buildCube((r, g, b) => [b, g, r], 128);
		const encoded128 = encodeCube(cube128);
		const id = customLutTextureId(encoded128);
		expect(id).not.toBeNull();

		const strip = getLutStrip(id!);
		expect(strip).not.toBeNull();
		expect(strip!.width).toBe(33 * 33);
		expect(strip!.height).toBe(33);
		const stats = getLutCacheStats();
		expect(stats.customCubeCount).toBe(1);
		expect(stats.customCubeBytes).toBeLessThanOrEqual(DEFAULT_CUSTOM_CUBE_BYTE_BUDGET);

		// Red corner (r=32, g=0, b=0) -> Blue (0, 0, 255)
		const redCorner = (0 * 33 * 33 + 0 * 33 + 32) * 4;
		expect([strip!.pixels[redCorner], strip!.pixels[redCorner + 1], strip!.pixels[redCorner + 2]]).toEqual([
			0, 0, 255,
		]);

		// Direct resolveRenderTree -> pressure -> buildFrameDescriptor(strict:true) also succeeds via rehydration
		const scene = buildScene({
			tracks: makeTracksWithAdjustmentLuts([encoded128]),
			mediaAssets: [makeMediaAsset()],
			duration: DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});
		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
			videoCache: makeFakeVideoCache(),
		});
		const resolved = await resolveRenderTree({ node: scene, renderer, time: 0, strict: true });
		expect(resolved.issues).toEqual([]);
		releaseUnpinnedCustomLuts();
		const built = await buildFrameDescriptor({ node: scene, renderer, strict: true });
		expect(built.missingAuxTextures).toEqual([]);
		expect(built.textures.some((t) => t.id === id)).toBe(true);
	});

	test("project switch and closeProject release unpinned LUT bytes back to baseline without breaking an in-flight render", async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();

		const makeProject = (id: string) => {
			const scene = buildDefaultScene({ name: id, isMain: true });
			return {
				metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) },
				scenes: [scene],
				currentSceneId: scene.id,
				settings: {
					fps: { numerator: 30, denominator: 1 },
					canvasSize: { width: 64, height: 64 },
					background: { type: "color", color: "#000000" },
				},
				version: 1,
			} as any;
		};

		editor.project.setActiveProject({ project: makeProject("proj-a") });
		const lutA = makeUniqueCubeEncoded(501);
		const idA = customLutTextureId(lutA)!;
		expect(getLutStrip(idA)).not.toBeNull();
		expect(getLutCacheStats().customCubeBytes).toBeGreaterThan(0);

		// Switching to project B releases project A's unpinned LUT cache
		editor.project.setActiveProject({ project: makeProject("proj-b") });
		expect(getLutCacheStats().customCubeCount).toBe(0);
		expect(getLutCacheStats().customCubeBytes).toBe(0);
		expect(getLutCacheStats().stripBytes).toBe(0);

		// Closing project while a render is in-flight keeps the frame's LUT alive, then drains to 0 on draw end
		const lutB = makeUniqueCubeEncoded(502);
		const sceneB = buildScene({
			tracks: makeTracksWithAdjustmentLuts([lutB]),
			mediaAssets: [makeMediaAsset()],
			duration: DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});

		let closedMidFrameSynced = 0;
		spies.push(spyOn(wasmCompositor, "ensureInitialized").mockImplementation(() => {}));
		spies.push(
			spyOn(wasmCompositor, "syncTextures").mockImplementation((textures: TextureUploadDescriptor[]) => {
				// Close project right before GPU upload consumes the LUT strip
				editor.project.closeProject();
				const luts = textures.filter(
					(t): t is RenderedTextureDescriptor => t.kind === "rendered" && t.id.startsWith("lut:custom:"),
				);
				closedMidFrameSynced = luts.length;
				for (const tex of luts) expect(captureStripPixels(tex).length).toBe(33 * 33 * 33 * 4);
			}),
		);
		spies.push(spyOn(wasmCompositor, "render").mockImplementation(() => {}));

		const renderer = new CanvasRenderer({
			width: 64,
			height: 64,
			fps: { numerator: 30, denominator: 1 },
			videoCache: makeFakeVideoCache(),
		});

		expect(await renderer.render({ node: sceneB, time: 0, complete: true })).toBe(true);
		expect(closedMidFrameSynced).toBe(1);

		const baseline = getLutCacheStats();
		expect(baseline.pinnedCount).toBe(0);
		expect(baseline.customCubeCount).toBe(0);
		expect(baseline.customCubeBytes).toBe(0);
		expect(baseline.stripCount).toBe(0);
		expect(baseline.stripBytes).toBe(0);
		expect(baseline.recentIdCount).toBe(0);
	});
});
