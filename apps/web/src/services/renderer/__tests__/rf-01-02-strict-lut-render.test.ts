import { beforeAll, describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { buildCube, encodeCube } from "@/effects/luts/cube";
import { getLutStrip } from "@/effects/luts/looks";
import { registerDefaultEffects } from "@/effects/definitions";
import { COLOR_EFFECT_TYPE } from "@/effects/definitions/studio/color";
import { GRADE_EFFECT_TYPE } from "@/effects/definitions/studio/grade";
import type { Effect } from "@/effects/types";
import type { MediaAsset } from "@/media/types";
import {
	PreviewRenderIssuesNotice,
	previewIssuesSignature,
} from "@/preview/components/render-issues-notice";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildFrameDescriptor } from "@/services/renderer/compositor/frame-descriptor";
import {
	IncompleteRenderError,
	type FrameItemDescriptor,
	type RenderIssue,
	type RenderedTextureDescriptor,
} from "@/services/renderer/compositor/types";
import { EffectLayerNode } from "@/services/renderer/nodes/effect-layer-node";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { VideoNode } from "@/services/renderer/nodes/video-node";
import {
	PreviewFrameScheduler,
	type PreviewRendererLike,
	type PreviewSnapshot,
} from "@/services/renderer/preview-scheduler";
import { resolveRenderTree } from "@/services/renderer/resolve";
import { buildScene } from "@/services/renderer/scene-builder";
import type { SceneTracks } from "@/timeline";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm";

const DURATION = mediaTime({ ticks: TICKS_PER_SECOND * 2 });

function makeRenderer(): CanvasRenderer {
	const canvas = { width: 320, height: 180 } as unknown as OffscreenCanvas;
	return {
		width: 320,
		height: 180,
		fps: { numerator: 30, denominator: 1 },
		videoCache: {
			getFrameAt: async () => ({ canvas, timestamp: 0, duration: 1 / 30 }),
			shownFrame: () => ({ canvas, timestamp: 0, duration: 1 / 30 }),
		},
	} as unknown as CanvasRenderer;
}

function makeMediaAsset(id = "media-clip-1"): MediaAsset {
	return {
		id,
		name: "synthetic.mp4",
		type: "video",
		url: `blob:${id}`,
		file: new File(["synthetic-video"], "synthetic.mp4", { type: "video/mp4" }),
		duration: 2,
		width: 320,
		height: 180,
		fps: { numerator: 30, denominator: 1 },
	} as unknown as MediaAsset;
}

function makeProjectTracks({
	clipId = "clip-main-1",
	mediaId = "media-clip-1",
	clipEffects = [],
	adjustmentLayer,
}: {
	clipId?: string;
	mediaId?: string;
	clipEffects?: Effect[];
	adjustmentLayer?: {
		id: string;
		effectType?: string;
		primaryEffectEnabled?: boolean;
		params?: Record<string, string | number | boolean>;
		effects?: Effect[];
	};
}): SceneTracks {
	const overlay = adjustmentLayer
		? [
				{
					id: "track-overlay-1",
					name: "Adjustment",
					type: "effect" as const,
					hidden: false,
					elements: [
						{
							id: adjustmentLayer.id,
							name: "Adjustment Layer",
							type: "effect" as const,
							startTime: mediaTime({ ticks: 0 }),
							duration: DURATION,
							trimStart: mediaTime({ ticks: 0 }),
							trimEnd: mediaTime({ ticks: 0 }),
							effectType: adjustmentLayer.effectType ?? "",
							primaryEffectEnabled: adjustmentLayer.primaryEffectEnabled,
							params: adjustmentLayer.params ?? {},
							effects: adjustmentLayer.effects,
						},
					],
				},
			]
		: [];
	return {
		main: {
			id: "track-main",
			name: "Main",
			type: "video",
			isMain: true,
			hidden: false,
			muted: false,
			elements: [
				{
					id: clipId,
					name: "Synthetic Clip",
					type: "video",
					mediaId,
					startTime: mediaTime({ ticks: 0 }),
					duration: DURATION,
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					effects: clipEffects,
				},
			],
		},
		overlay,
		audio: [],
	} as unknown as SceneTracks;
}

function makeIdentityLutData(size = 17): string {
	return encodeCube(buildCube((r, g, b) => [r, g, b], size));
}

function makeRedBlueSwapLutData(size = 17): string {
	return encodeCube(buildCube((r, g, b) => [b, g, r], size));
}

function captureRenderedStripPixels(descriptor: RenderedTextureDescriptor): Uint8ClampedArray {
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
		else Reflect.deleteProperty(globalThis, "ImageData");
	}
}

function extractPasses(items: FrameItemDescriptor[]) {
	return items.flatMap((item) => {
		if (item.type === "layer") return item.effectPassGroups;
		if (item.type === "sceneEffect") return item.effectPassGroups;
		return [];
	});
}

describe("RF-01 & RF-02: strict LUT & optional aux texture rendering", () => {
	beforeAll(async () => {
		await installOpenCutWasm();
		registerDefaultEffects();
	});

	describe("RF-01: Grade LUT with neutral curves uses explicit null aux0 slot without weakening missing-LUT strictness", () => {
		test("project -> buildScene -> resolveRenderTree -> buildFrameDescriptor(strict:true) accepts Grade LUT clean with neutral curves and with active curves", async () => {
			const media = makeMediaAsset();
			const renderer = makeRenderer();

			// 1. Neutral curves + built-in LUT "clean" on a clip
			const neutralTracks = makeProjectTracks({
				clipEffects: [
					{ id: "grade-node-1", type: GRADE_EFFECT_TYPE, enabled: true, params: { lut: "clean" } },
				],
			});
			const neutralScene = buildScene({
				tracks: neutralTracks,
				mediaAssets: [media],
				duration: DURATION,
				canvasSize: { width: 320, height: 180 },
				background: { type: "color", color: "#000000" },
				isPreview: false,
			});
			const resolvedNeutral = await resolveRenderTree({
				node: neutralScene,
				renderer,
				time: 0,
				strict: true,
			});
			expect(resolvedNeutral.issues).toEqual([]);
			const builtNeutral = await buildFrameDescriptor({
				node: neutralScene,
				renderer,
				strict: true,
			});
			expect(builtNeutral.missingAuxTextures).toEqual([]);
			const neutralPasses = extractPasses(builtNeutral.frame.items);
			expect(neutralPasses).toHaveLength(1);
			expect(neutralPasses[0][0].shader).toBe(GRADE_EFFECT_TYPE);
			expect(neutralPasses[0][0].textures).toEqual([null, "lut:look:clean"]);
			expect(builtNeutral.textures.some((t) => t.id === "lut:look:clean")).toBe(true);
			expect(builtNeutral.textures.some((t) => t.id === "grade:none")).toBe(false);

			// 2. Non-neutral curves + built-in LUT "clean" (positive control)
			const curvedTracks = makeProjectTracks({
				clipEffects: [
					{
						id: "grade-node-2",
						type: GRADE_EFFECT_TYPE,
						enabled: true,
						params: { lut: "clean", curveR: "0,0;0.5,0.6;1,1" },
					},
				],
			});
			const curvedScene = buildScene({
				tracks: curvedTracks,
				mediaAssets: [media],
				duration: DURATION,
				canvasSize: { width: 320, height: 180 },
				background: { type: "color", color: "#000000" },
				isPreview: false,
			});
			const resolvedCurved = await resolveRenderTree({
				node: curvedScene,
				renderer,
				time: 0,
				strict: true,
			});
			expect(resolvedCurved.issues).toEqual([]);
			const builtCurved = await buildFrameDescriptor({
				node: curvedScene,
				renderer,
				strict: true,
			});
			expect(builtCurved.missingAuxTextures).toEqual([]);
			const curvedPasses = extractPasses(builtCurved.frame.items);
			expect(curvedPasses[0][0].textures?.[0]).toMatch(/^grade:curves:/);
			expect(curvedPasses[0][0].textures?.[1]).toBe("lut:look:clean");
			expect(builtCurved.textures.some((t) => t.id.startsWith("grade:curves:"))).toBe(true);
			expect(builtCurved.textures.some((t) => t.id === "lut:look:clean")).toBe(true);
		});

		test("adjustment-layer Grade LUT clean + neutral curves passes strict, while genuinely missing LUT or literal 'grade:none' string still fails strict", async () => {
			const renderer = makeRenderer();

			// Valid adjustment-layer Grade LUT with neutral curves
			const okRoot = new RootNode({ duration: DURATION });
			okRoot.add(
				new EffectLayerNode({
					effectType: GRADE_EFFECT_TYPE,
					effectParams: { lut: "clean" },
					timeOffset: 0,
					duration: DURATION,
					elementId: "adj-grade-ok",
					effectId: "grade-ok",
				}),
			);
			const resOk = await resolveRenderTree({ node: okRoot, renderer, time: 0, strict: true });
			expect(resOk.issues).toEqual([]);
			const builtOk = await buildFrameDescriptor({ node: okRoot, renderer, strict: true });
			expect(builtOk.missingAuxTextures).toEqual([]);
			expect(builtOk.textures.map((t) => t.id)).toEqual(["lut:look:clean"]);

			// Genuinely missing LUT on aux1 (with null on aux0) MUST STILL throw IncompleteRenderError
			const missingLutRoot = new RootNode({ duration: DURATION });
			missingLutRoot.add(
				new EffectLayerNode({
					effectType: GRADE_EFFECT_TYPE,
					effectParams: { lut: "nonexistent_look_id" },
					timeOffset: 0,
					duration: DURATION,
					elementId: "adj-grade-missing",
					effectId: "grade-missing",
				}),
			);
			await resolveRenderTree({ node: missingLutRoot, renderer, time: 0, strict: true });
			try {
				await buildFrameDescriptor({ node: missingLutRoot, renderer, strict: true });
				throw new Error("Expected IncompleteRenderError for genuinely missing LUT");
			} catch (err) {
				expect(err).toBeInstanceOf(IncompleteRenderError);
				const issues = (err as IncompleteRenderError).issues;
				expect(issues).toHaveLength(1);
				expect(issues[0]).toMatchObject({
					kind: "missing-aux-texture",
					shader: GRADE_EFFECT_TYPE,
					textureId: "lut:look:nonexistent_look_id",
				});
			}

			// Counterexample: literal "grade:none" or "" string is NOT special-cased; strict rejects both
			for (const badSlot of ["grade:none", ""]) {
				const badRoot = new RootNode({ duration: DURATION });
				const layer = new VideoNode({
					mediaId: "m1",
					elementId: "clip-bad-slot",
					url: "blob:m1",
					file: new File(["a"], "a.mp4"),
					timeOffset: 0,
					duration: DURATION,
					trimStart: 0,
					trimEnd: 0,
					transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
					opacity: 1,
				});
				layer.resolved = {
					localTime: 0,
					transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
					opacity: 1,
					effectPasses: [
						[{ shader: GRADE_EFFECT_TYPE, uniforms: {}, textures: [badSlot, "lut:look:clean"] }],
					],
					source: { width: 320, height: 180 } as unknown as OffscreenCanvas,
					sourceWidth: 320,
					sourceHeight: 180,
				};
				badRoot.add(layer);
				try {
					await buildFrameDescriptor({ node: badRoot, renderer, strict: true });
					throw new Error(`Expected IncompleteRenderError for bad slot «${badSlot}»`);
				} catch (err) {
					expect(err).toBeInstanceOf(IncompleteRenderError);
					expect((err as IncompleteRenderError).issues[0]).toMatchObject({
						kind: "missing-aux-texture",
						shader: GRADE_EFFECT_TYPE,
						textureId: badSlot,
					});
				}
			}
		});

		test("valid custom LUT & built-in LUT produce bit-identical passes, uniforms, and LUT strip pixels between preview and strict export", async () => {
			const media = makeMediaAsset();
			const renderer = makeRenderer();
			const swapLutData = makeRedBlueSwapLutData(33);

			for (const [label, effects] of [
				[
					"grade-custom-swap-neutral-curves",
					[{ id: "g-swap", type: GRADE_EFFECT_TYPE, enabled: true, params: { lut: "custom", lutData: swapLutData } }],
				],
				[
					"grade-builtin-clean-neutral-curves",
					[{ id: "g-clean", type: GRADE_EFFECT_TYPE, enabled: true, params: { lut: "clean" } }],
				],
				[
					"color-custom-swap",
					[{ id: "c-swap", type: COLOR_EFFECT_TYPE, enabled: true, params: { look: "custom", lutData: swapLutData } }],
				],
			] as Array<[string, Effect[]]>) {
				const tracks = makeProjectTracks({ clipEffects: effects });
				const previewScene = buildScene({
					tracks,
					mediaAssets: [media],
					duration: DURATION,
					canvasSize: { width: 320, height: 180 },
					background: { type: "color", color: "#000000" },
					isPreview: true,
				});
				const exportScene = buildScene({
					tracks,
					mediaAssets: [media],
					duration: DURATION,
					canvasSize: { width: 320, height: 180 },
					background: { type: "color", color: "#000000" },
					isPreview: false,
				});

				const previewRes = await resolveRenderTree({ node: previewScene, renderer, time: 0, strict: false });
				const exportRes = await resolveRenderTree({ node: exportScene, renderer, time: 0, strict: true });
				expect(previewRes.issues, label).toEqual([]);
				expect(exportRes.issues, label).toEqual([]);

				const previewBuilt = await buildFrameDescriptor({ node: previewScene, renderer, strict: false });
				const exportBuilt = await buildFrameDescriptor({ node: exportScene, renderer, strict: true });
				expect(previewBuilt.missingAuxTextures, label).toEqual([]);
				expect(exportBuilt.missingAuxTextures, label).toEqual([]);

				expect(extractPasses(exportBuilt.frame.items), label).toEqual(
					extractPasses(previewBuilt.frame.items),
				);

				const previewLutTex = previewBuilt.textures.find(
					(t): t is RenderedTextureDescriptor => t.kind === "rendered" && t.id.startsWith("lut:"),
				);
				const exportLutTex = exportBuilt.textures.find(
					(t): t is RenderedTextureDescriptor => t.kind === "rendered" && t.id.startsWith("lut:"),
				);
				expect(previewLutTex, label).toBeDefined();
				expect(exportLutTex, label).toBeDefined();
				expect(exportLutTex!.id, label).toBe(previewLutTex!.id);
				const previewPixels = captureRenderedStripPixels(previewLutTex!);
				const exportPixels = captureRenderedStripPixels(exportLutTex!);
				expect(exportPixels, label).toEqual(previewPixels);

				// Verify the swap LUT strip genuinely swaps red (r=32, g=0, b=0) -> blue (0, 0, 255)
				if (label.includes("swap")) {
					const strip = getLutStrip(exportLutTex!.id)!;
					const redCornerOffset = (0 * 33 * 33 + 0 * 33 + 32) * 4;
					expect([
						strip.pixels[redCornerOffset],
						strip.pixels[redCornerOffset + 1],
						strip.pixels[redCornerOffset + 2],
					]).toEqual([0, 0, 255]);
				}
			}
		});
	});

	describe("RF-02: missing/corrupt custom LUT on active Color or Grade fails strict with typed clip/effect issue and diagnoses preview", () => {
		const invalidPayloads: Array<[string, Record<string, string | number | boolean>, "missing-lut-data" | "corrupt-lut-data"]> = [
			["missing-undefined", {}, "missing-lut-data"],
			["missing-empty", { lutData: "" }, "missing-lut-data"],
			["missing-whitespace", { lutData: "   " }, "missing-lut-data"],
			["corrupt-base64", { lutData: "not-valid-base64!" }, "corrupt-lut-data"],
			["corrupt-wrong-length", { lutData: btoa("not-a-cube-buffer") }, "corrupt-lut-data"],
		];

		test("clip effects: Color look:custom and Grade lut:custom reject missing/corrupt lutData in strict export and report typed clipId/effectId in preview", async () => {
			const media = makeMediaAsset();
			const renderer = makeRenderer();

			for (const [label, extra, expectedReason] of invalidPayloads) {
				for (const [effectType, effectId, selectorParam] of [
					[COLOR_EFFECT_TYPE, "fx-color-1", { look: "custom", lutName: "BrokenColor.cube" }],
					[GRADE_EFFECT_TYPE, "fx-grade-1", { lut: "custom", lutName: "BrokenGrade.cube" }],
				] as const) {
					const tracks = makeProjectTracks({
						clipId: "clip-hero-42",
						clipEffects: [
							{
								id: effectId,
								type: effectType,
								enabled: true,
								params: { ...selectorParam, ...extra },
							},
						],
					});
					const scene = buildScene({
						tracks,
						mediaAssets: [media],
						duration: DURATION,
						canvasSize: { width: 320, height: 180 },
						background: { type: "color", color: "#000000" },
						isPreview: false,
					});

					// Strict/export MUST throw IncompleteRenderError with typed issue + clip/effect ID
					try {
						await resolveRenderTree({ node: scene, renderer, time: 0, strict: true });
						throw new Error(`Expected IncompleteRenderError for ${effectType} (${label})`);
					} catch (err) {
						expect(err).toBeInstanceOf(IncompleteRenderError);
						const issues = (err as IncompleteRenderError).issues;
						expect(issues).toHaveLength(1);
						expect(issues[0]).toMatchObject({
							kind: "invalid-effect-resource",
							effectType,
							effectId,
							clipId: "clip-hero-42",
							resource: "custom-lut",
							reason: expectedReason,
						});
						expect(issues[0].message).toContain("clip-hero-42");
						expect(issues[0].message).toContain(effectId);
					}

					// Preview (`strict: false`) MUST keep rendering without throwing and report the typed issue
					const previewRes = await resolveRenderTree({ node: scene, renderer, time: 0, strict: false });
					expect(previewRes.issues).toHaveLength(1);
					expect(previewRes.issues[0]).toMatchObject({
						kind: "invalid-effect-resource",
						effectType,
						effectId,
						clipId: "clip-hero-42",
						resource: "custom-lut",
						reason: expectedReason,
					});
					const previewBuilt = await buildFrameDescriptor({ node: scene, renderer, strict: false });
					expect(previewBuilt.frame.items.some((item) => item.type === "layer")).toBe(true);
				}
			}
		});

		test("adjustment layers (primary Color and Grade node in element.effects) reject corrupt custom LUT in strict mode with layer & effect IDs", async () => {
			const media = makeMediaAsset();
			const renderer = makeRenderer();

			// Primary adjustment layer: studio.color with corrupt custom LUT + valid exposure
			const primaryTracks = makeProjectTracks({
				adjustmentLayer: {
					id: "adj-layer-color",
					effectType: COLOR_EFFECT_TYPE,
					params: { look: "custom", lutData: "not-valid-base64!", exposure: 0.4 },
				},
			});
			const primaryScene = buildScene({
				tracks: primaryTracks,
				mediaAssets: [media],
				duration: DURATION,
				canvasSize: { width: 320, height: 180 },
				background: { type: "color", color: "#000000" },
				isPreview: false,
			});
			try {
				await resolveRenderTree({ node: primaryScene, renderer, time: 0, strict: true });
				throw new Error("Expected IncompleteRenderError for adjustment-layer Color");
			} catch (err) {
				expect(err).toBeInstanceOf(IncompleteRenderError);
				expect((err as IncompleteRenderError).issues[0]).toMatchObject({
					kind: "invalid-effect-resource",
					effectType: COLOR_EFFECT_TYPE,
					clipId: "adj-layer-color",
					effectId: "adj-layer-color",
					resource: "custom-lut",
					reason: "corrupt-lut-data",
				});
			}

			// Preview still renders the valid exposure pass while reporting the LUT issue
			const previewPrimary = await resolveRenderTree({ node: primaryScene, renderer, time: 0, strict: false });
			expect(previewPrimary.issues).toHaveLength(1);
			const previewPrimaryBuilt = await buildFrameDescriptor({ node: primaryScene, renderer, strict: false });
			expect(
				extractPasses(previewPrimaryBuilt.frame.items).some((g) => g.some((p) => p.shader === COLOR_EFFECT_TYPE)),
			).toBe(true);

			// Adjustment layer grade node in element.effects
			const gradeTracks = makeProjectTracks({
				adjustmentLayer: {
					id: "adj-layer-grade",
					effects: [
						{
							id: "grade-node-corrupt",
							type: GRADE_EFFECT_TYPE,
							enabled: true,
							params: { lut: "custom", lutData: "not-valid-base64!" },
						},
					],
				},
			});
			const gradeScene = buildScene({
				tracks: gradeTracks,
				mediaAssets: [media],
				duration: DURATION,
				canvasSize: { width: 320, height: 180 },
				background: { type: "color", color: "#000000" },
				isPreview: false,
			});
			try {
				await resolveRenderTree({ node: gradeScene, renderer, time: 0, strict: true });
				throw new Error("Expected IncompleteRenderError for adjustment-layer Grade");
			} catch (err) {
				expect(err).toBeInstanceOf(IncompleteRenderError);
				expect((err as IncompleteRenderError).issues[0]).toMatchObject({
					kind: "invalid-effect-resource",
					effectType: GRADE_EFFECT_TYPE,
					clipId: "adj-layer-grade",
					effectId: "grade-node-corrupt",
					resource: "custom-lut",
					reason: "corrupt-lut-data",
				});
			}
		});

		test("controls: disabled effect, bypassed filter/mix=0, look/lut='none', and valid identity custom LUT all pass strict cleanly", async () => {
			const media = makeMediaAsset();
			const renderer = makeRenderer();
			const identityData = makeIdentityLutData(33);

			const passingCases: Array<[string, Effect[]]> = [
				[
					"color-disabled-corrupt",
					[{ id: "c1", type: COLOR_EFFECT_TYPE, enabled: false, params: { look: "custom", lutData: "not-valid-base64!" } }],
				],
				[
					"color-filter-bypassed-corrupt",
					[
						{
							id: "c2",
							type: COLOR_EFFECT_TYPE,
							enabled: true,
							params: { filterEnabled: false, look: "custom", lutData: "not-valid-base64!" },
						},
					],
				],
				[
					"color-look-none-stale-corrupt-data",
					[{ id: "c3", type: COLOR_EFFECT_TYPE, enabled: true, params: { look: "none", lutData: "not-valid-base64!" } }],
				],
				[
					"color-valid-identity-custom-lut",
					[{ id: "c4", type: COLOR_EFFECT_TYPE, enabled: true, params: { look: "custom", lutData: identityData } }],
				],
				[
					"grade-disabled-corrupt",
					[{ id: "g1", type: GRADE_EFFECT_TYPE, enabled: false, params: { lut: "custom", lutData: "not-valid-base64!" } }],
				],
				[
					"grade-mix-zero-corrupt",
					[{ id: "g2", type: GRADE_EFFECT_TYPE, enabled: true, params: { mix: 0, lut: "custom", lutData: "not-valid-base64!" } }],
				],
				[
					"grade-lut-none-stale-corrupt-data",
					[{ id: "g3", type: GRADE_EFFECT_TYPE, enabled: true, params: { lut: "none", lutData: "not-valid-base64!" } }],
				],
				[
					"grade-valid-identity-custom-lut-neutral-curves",
					[{ id: "g4", type: GRADE_EFFECT_TYPE, enabled: true, params: { lut: "custom", lutData: identityData } }],
				],
			];

			for (const [label, effects] of passingCases) {
				const tracks = makeProjectTracks({ clipEffects: effects });
				const scene = buildScene({
					tracks,
					mediaAssets: [media],
					duration: DURATION,
					canvasSize: { width: 320, height: 180 },
					background: { type: "color", color: "#000000" },
					isPreview: false,
				});
				const resolved = await resolveRenderTree({ node: scene, renderer, time: 0, strict: true });
				expect(resolved.issues, label).toEqual([]);
				const built = await buildFrameDescriptor({ node: scene, renderer, strict: true });
				expect(built.missingAuxTextures, label).toEqual([]);
				if (label.includes("valid-identity")) {
					expect(built.textures.some((t) => t.id.startsWith("lut:custom:")), label).toBe(true);
				}
			}
		});

		test("preview pipeline surfaces typed LUT diagnosis through PreviewFrameScheduler to PreviewRenderIssuesNotice and clears when fixed", async () => {
			const media = makeMediaAsset();
			const resolveRenderer = makeRenderer();
			const brokenScene = buildScene({
				tracks: makeProjectTracks({
					clipId: "clip-preview-1",
					clipEffects: [
						{
							id: "fx-color-broken",
							type: COLOR_EFFECT_TYPE,
							enabled: true,
							params: { look: "custom", lutName: "Damaged.cube", lutData: "not-valid-base64!" },
						},
					],
				}),
				mediaAssets: [media],
				duration: DURATION,
				canvasSize: { width: 320, height: 180 },
				background: { type: "color", color: "#000000" },
				isPreview: true,
			});
			const fixedScene = buildScene({
				tracks: makeProjectTracks({
					clipId: "clip-preview-1",
					clipEffects: [
						{
							id: "fx-color-broken",
							type: COLOR_EFFECT_TYPE,
							enabled: true,
							params: { look: "custom", lutName: "Identity.cube", lutData: makeIdentityLutData(17) },
						},
					],
				}),
				mediaAssets: [media],
				duration: DURATION,
				canvasSize: { width: 320, height: 180 },
				background: { type: "color", color: "#000000" },
				isPreview: true,
			});

			let activeScene = brokenScene;
			const presentedIssues: RenderIssue[][] = [];
			const fakeRenderer: PreviewRendererLike = {
				fps: { numerator: 30, denominator: 1 },
				lastFrameLate: null,
				lastFrameIssues: [],
				lastFrameMissingLayers: [],
				showsOwnFrame: () => true,
				isCompositorBlocked: () => false,
				async render({ node, time }) {
					const res = await resolveRenderTree({ node, renderer: resolveRenderer, time, strict: false });
					fakeRenderer.lastFrameIssues = res.issues;
					fakeRenderer.lastFrameMissingLayers = res.missingLayers;
					await buildFrameDescriptor({ node, renderer: resolveRenderer, strict: false });
					return true;
				},
			};

			const queuedFrames: Array<() => void> = [];
			const scheduler = new PreviewFrameScheduler({
				getRenderer: () => fakeRenderer,
				getSnapshot: (): PreviewSnapshot => ({
					scene: activeScene,
					time: 0,
					frame: 0,
					playing: false,
					scrubbing: false,
				}),
				onCompositorAvailable: () => () => {},
				onPresented: (_snapshot, { issues }) => {
					presentedIssues.push([...issues]);
				},
				requestFrame: (cb) => {
					queuedFrames.push(cb);
					return queuedFrames.length;
				},
				cancelFrame: () => {},
			});

			try {
				// 1. Broken frame: preview presents degraded frame and surfaces clear diagnosis
				scheduler.schedule();
				queuedFrames.shift()?.();
				await new Promise((r) => setTimeout(r, 10));
				expect(presentedIssues).toHaveLength(1);
				expect(presentedIssues[0]).toHaveLength(1);
				expect(presentedIssues[0][0]).toMatchObject({
					kind: "invalid-effect-resource",
					effectType: COLOR_EFFECT_TYPE,
					effectId: "fx-color-broken",
					clipId: "clip-preview-1",
					resource: "custom-lut",
					reason: "corrupt-lut-data",
				});

				const brokenHtml = renderToStaticMarkup(
					React.createElement(PreviewRenderIssuesNotice, { issues: presentedIssues[0] }),
				);
				expect(brokenHtml).toContain("data-preview-render-issues");
				expect(brokenHtml).toContain("Damaged.cube");
				expect(brokenHtml).toContain("clip-preview-1");
				expect(previewIssuesSignature(presentedIssues[0])).not.toBe("");

				// 2. Fixed frame: preview clears the diagnostic notice cleanly
				activeScene = fixedScene;
				scheduler.schedule();
				queuedFrames.shift()?.();
				await new Promise((r) => setTimeout(r, 10));
				expect(presentedIssues).toHaveLength(2);
				expect(presentedIssues[1]).toEqual([]);
				expect(previewIssuesSignature(presentedIssues[1])).toBe("");
				expect(
					renderToStaticMarkup(
						React.createElement(PreviewRenderIssuesNotice, { issues: presentedIssues[1] }),
					),
				).toBe("");
			} finally {
				scheduler.dispose();
			}
		});
	});
});
