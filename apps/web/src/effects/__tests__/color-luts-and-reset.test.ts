import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ParamValues } from "@/params";
import type { StudioLook } from "@/effects/luts/kadr-preset";
import type { DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import type { EffectElement, TimelineElement, VideoElement } from "@/timeline";
import { buildCube, encodeCube, sampleCube } from "@/effects/luts/cube";
import { customLutTextureId, getCubeForTextureId, releaseUnpinnedCustomLuts } from "@/effects/luts/looks";

let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let animation: typeof import("@/animation");
let colorDef: typeof import("@/effects/definitions/studio/color");
let adjustmentView: typeof import("@/effects/components/adjustment-view");
let dragDrop: typeof import("@/timeline/controllers/drag-drop-controller");

const S = 120000;

beforeAll(async () => {
	await installOpenCutWasm();
	[core, elements, animation, colorDef, adjustmentView, dragDrop] = await Promise.all([
		import("@/core"),
		import("@/timeline/element-utils"),
		import("@/animation"),
		import("@/effects/definitions/studio/color"),
		import("@/effects/components/adjustment-view"),
		import("@/timeline/controllers/drag-drop-controller"),
	]);
	(await import("@/effects/definitions")).registerDefaultEffects();
});

function createEditorFixture(projectId = "fx-audit-proj") {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: projectId, name: projectId, createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const mainTrackId = editor.scenes.getActiveScene().tracks.main.id;

	const addClip = (name: string, startSec: number): { trackId: string; elementId: string } => {
		const built = elements.buildElementFromMedia({
			mediaId: `src-${name}`,
			mediaType: "video",
			name,
			duration: (4 * S) as never,
			startTime: (startSec * S) as never,
		});
		editor.timeline.insertElement({
			element: { ...built, sourceDuration: 4 * S } as never,
			placement: { mode: "explicit", trackId: mainTrackId } as never,
		});
		const inserted = editor.scenes.getActiveScene().tracks.main.elements.find((e) => e.name === name);
		if (!inserted) throw new Error(`Failed to insert clip ${name}`);
		return { trackId: mainTrackId, elementId: inserted.id };
	};

	const readClip = (ref: { trackId: string; elementId: string }): VideoElement => {
		const found = editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element;
		if (!found) throw new Error("clip not found");
		return found as VideoElement;
	};

	const readLayer = (ref: { trackId: string; elementId: string }): EffectElement => {
		const found = editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element;
		if (!found) throw new Error("layer not found");
		return found as EffectElement;
	};

	const makeDropController = (scroll: HTMLDivElement | null = null) => {
		const config: DragDropConfig = {
			zoomLevel: 1,
			getContainerEl: () => null,
			getHeaderEl: () => null,
			getTracksScrollEl: () => scroll,
			getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }) as never,
			getActiveProjectId: () => editor.project.getActiveOrNull()?.metadata.id ?? null,
			getSceneTracks: () => editor.scenes.getActiveScene().tracks,
			getActiveSceneId: () => editor.scenes.getActiveSceneOrNull()?.id,
			getCurrentPlayheadTime: () => editor.playback.getCurrentTime(),
			getMediaAssets: () => [],
			dragSource: editor.timeline.dragSource,
			insertElement: (args) => editor.timeline.insertElement(args),
			addClipEffect: (args) => editor.timeline.addClipEffect(args),
			executeCommand: (command) => editor.command.execute({ command }),
			addMediaAsset: async () => null,
			isSnappingEnabled: () => false,
		};
		return new dragDrop.DragDropController({ configRef: { current: config } });
	};

	return { editor, scene, mainTrackId, addClip, readClip, readLayer, makeDropController };
}

function makeSwapLutEncoded(): string {
	return encodeCube(buildCube((r, g, b) => [b, g, r], 33));
}

function makeInvertLutEncoded(): string {
	return encodeCube(buildCube((r, g, b) => [1 - r, 1 - g, 1 - b], 33));
}

function makeIdentityLutEncoded(): string {
	return encodeCube(buildCube((r, g, b) => [r, g, b], 33));
}

describe("FX-01: carry actual imported LUT through drag and drop", () => {
	test.each(["night", "custom"])("hovering and dropping the %s filter tile edits the existing adjustment layer in place", async (id) => {
		const { editor, readLayer, makeDropController } = createEditorFixture();
		const layer = elements.buildEffectElement({ effectType: colorDef.COLOR_EFFECT_TYPE, startTime: 0 as never });
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", newTrack: true },
			element: { ...layer, primaryEffectEnabled: false, params: { ...layer.params, exposure: 0.5, look: "warmPhone" } },
		});
		const row = editor.scenes.getActiveScene().tracks.overlay[0];
		const ref = { trackId: row.id, elementId: row.elements[0].id };
		const before = readLayer(ref);
		const depth = editor.command.depth();
		const scroll = { getBoundingClientRect: () => ({ left: 0, top: 0 }), scrollLeft: 0, scrollTop: 0 } as unknown as HTMLDivElement;
		const controller = makeDropController(scroll);
		const { getTracksTopOffset } = await import("@/timeline/tracks-offset");
		const lutData = id === "custom" ? makeSwapLutEncoded() : undefined;
		const tile = adjustmentView.buildLookTileDragData({ id, name: "Tile", lutData });
		expect(tile).not.toBeNull();
		const dataTransfer = { types: ["application/x-timeline-drag"], setData() {}, files: [] } as unknown as DataTransfer;
		const event = { clientX: 25, clientY: getTracksTopOffset() + 12, dataTransfer, preventDefault() {} } as unknown as import("react").DragEvent;
		try {
			editor.timeline.dragSource.begin({ dataTransfer, dragData: tile! });
			controller.onDragOver(event);
			expect(controller.dropTarget?.targetElement).toEqual(ref);
			controller.onDrop(event);
			expect(editor.scenes.getActiveScene().tracks.overlay).toHaveLength(1);
			expect(readLayer(ref)).toMatchObject({ id: before.id, primaryEffectEnabled: true, params: { look: id, exposure: 0.5 } });
			expect(colorDef.colorComponentEnabled(readLayer(ref).params, "adjustment")).toBe(false);
			expect(readLayer(ref).effects ?? []).toHaveLength(0);
			if (lutData) expect(readLayer(ref).params.lutData).toBe(lutData);
			expect(editor.command.depth()).toBe(depth + 1);
			const applied = readLayer(ref);
			editor.command.undo();
			expect(readLayer(ref)).toEqual(before);
			editor.command.redo();
			expect(readLayer(ref)).toEqual(applied);
		} finally {
			editor.timeline.dragSource.end();
			controller.destroy();
		}
	});

	test("dropping custom LUT tile transfers real LUT digest to neutral B, overwrites C's invert LUT, and creates a valid layer on blank space", () => {
		const { editor, addClip, readClip, makeDropController } = createEditorFixture();
		const clipA = addClip("A", 0);
		const clipB = addClip("B", 4);
		const clipC = addClip("C", 8);

		const swapData = makeSwapLutEncoded();
		const invertData = makeInvertLutEncoded();
		const swapDigest = customLutTextureId(swapData)!;
		const invertDigest = customLutTextureId(invertData)!;

		// Setup A with swap LUT, B with exposure + grade node, C with invert LUT + exposure
		editor.timeline.addClipEffect({
			...clipA,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { look: "custom", lutData: swapData, lutName: "RB Swap", lutDigest: swapDigest },
		});
		editor.timeline.addClipEffect({ ...clipB, effectType: "studio.grade" });
		editor.timeline.addClipEffect({ ...clipB, effectType: colorDef.COLOR_EFFECT_TYPE, params: { exposure: 0.75 } });
		editor.timeline.addClipEffect({
			...clipC,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { exposure: -0.5, look: "custom", lutData: invertData, lutName: "Invert", lutDigest: invertDigest },
		});

		const dragData = adjustmentView.buildLookTileDragData({ id: "custom", name: "RB Swap", lutData: swapData });
		expect(dragData).not.toBeNull();
		expect(dragData!.params.lutData).toBe(swapData);
		expect(dragData!.params.lutName).toBe("RB Swap");
		expect(dragData!.params.lutDigest).toBe(swapDigest);

		const controller = makeDropController();
		const executeDrop = (controller as unknown as {
			executeEffectDrop: (args: { target: unknown; dragData: unknown }) => void;
		}).executeEffectDrop.bind(controller);

		// Drop onto B (neutral look, keeps exposure + grade order)
		executeDrop({
			target: { trackIndex: 0, isNewTrack: false, insertPosition: null, xPosition: 0, targetElement: clipB },
			dragData,
		});
		const bEffects = readClip(clipB).effects!;
		expect(bEffects.map((e) => e.type)).toEqual(["studio.color", "studio.grade"]);
		expect(bEffects[0].params.exposure).toBe(0.75);
		expect(bEffects[0].params.lutName).toBe("RB Swap");
		expect(colorDef.colorLutTextureId(bEffects[0].params)).toBe(swapDigest);

		// Drop onto C (had unrelated invert LUT — must overwrite with RB Swap, never borrow invert!)
		executeDrop({
			target: { trackIndex: 0, isNewTrack: false, insertPosition: null, xPosition: 0, targetElement: clipC },
			dragData,
		});
		const cColorAfter = readClip(clipC).effects!.find((e) => e.type === colorDef.COLOR_EFFECT_TYPE)!;
		expect(cColorAfter.params.exposure).toBe(-0.5);
		expect(cColorAfter.params.lutName).toBe("RB Swap");
		expect(colorDef.colorLutTextureId(cColorAfter.params)).toBe(swapDigest);

		// Drop onto blank timeline space -> creates effect layer carrying the real swap LUT
		const overlayBefore = editor.scenes.getActiveScene().tracks.overlay.length;
		executeDrop({
			target: { trackIndex: 0, isNewTrack: true, insertPosition: "above", xPosition: (2 * S) as never, targetElement: null },
			dragData,
		});
		const effectLayers = editor.scenes
			.getActiveScene()
			.tracks.overlay.flatMap((t): TimelineElement[] => t.elements)
			.filter((el): el is EffectElement => el.type === "effect");
		expect(editor.scenes.getActiveScene().tracks.overlay.length).toBe(overlayBefore + 1);
		expect(effectLayers).toHaveLength(1);
		expect(effectLayers[0].name).toBe("RB Swap");
		expect(colorDef.colorLutTextureId(effectLayers[0].params)).toBe(swapDigest);

		// Verify RGB test patches match A within 1 8-bit code value
		const cubeA = getCubeForTextureId(colorDef.colorLutTextureId(readClip(clipA).effects![0].params)!)!;
		const cubeB = getCubeForTextureId(colorDef.colorLutTextureId(readClip(clipB).effects![0].params)!)!;
		const cubeC = getCubeForTextureId(colorDef.colorLutTextureId(cColorAfter.params)!)!;
		const cubeLayer = getCubeForTextureId(colorDef.colorLutTextureId(effectLayers[0].params)!)!;
		for (const [r, g, b] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [64 / 255, 128 / 255, 192 / 255]] as const) {
			const ref = sampleCube(cubeA, r, g, b);
			for (const candidate of [cubeB, cubeC, cubeLayer]) {
				const out = sampleCube(candidate, r, g, b);
				for (let ch = 0; ch < 3; ch++) {
					expect(Math.abs(Math.round(out[ch] * 255) - Math.round(ref[ch] * 255))).toBeLessThanOrEqual(1);
				}
			}
		}

		// Undo blank-space layer creation (1 undo step)
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks.overlay.flatMap((t): TimelineElement[] => t.elements)).toHaveLength(0);

		// Undo C drop (1 undo step restores C's previous invert digest & name!)
		editor.command.undo();
		const cColorRestored = readClip(clipC).effects!.find((e) => e.type === colorDef.COLOR_EFFECT_TYPE)!;
		expect(cColorRestored.params.lutName).toBe("Invert");
		expect(colorDef.colorLutTextureId(cColorRestored.params)).toBe(invertDigest);

		// Simulate save & reopen (memory cleared, no external .cube file): serialized params rehydrate cleanly
		const savedParams: ParamValues = JSON.parse(JSON.stringify(readClip(clipB).effects![0].params));
		releaseUnpinnedCustomLuts();
		expect(colorDef.colorLutTextureId(savedParams)).toBe(swapDigest);
	});

	test("rejects unavailable/corrupt custom LUT drag payloads before mutating targets or creating layers", () => {
		const { editor, addClip, readClip, makeDropController } = createEditorFixture();
		const clipC = addClip("C", 0);
		const invertData = makeInvertLutEncoded();
		const invertDigest = customLutTextureId(invertData)!;
		editor.timeline.addClipEffect({
			...clipC,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { look: "custom", lutData: invertData, lutName: "Invert", lutDigest: invertDigest },
		});

		const controller = makeDropController();
		const executeDrop = (controller as unknown as {
			executeEffectDrop: (args: { target: unknown; dragData: unknown }) => void;
		}).executeEffectDrop.bind(controller);

		const badPayloads = [
			{ id: "look:custom", type: "effect", name: "Broken", effectType: colorDef.COLOR_EFFECT_TYPE, targetElementTypes: ["video"], params: { look: "custom" } },
			{ id: "look:custom", type: "effect", name: "Corrupt", effectType: colorDef.COLOR_EFFECT_TYPE, targetElementTypes: ["video"], params: { look: "custom", lutData: "not-valid-base64!!!" } },
			{ id: "look:custom", type: "effect", name: "Tampered", effectType: colorDef.COLOR_EFFECT_TYPE, targetElementTypes: ["video"], params: { look: "custom", lutData: makeSwapLutEncoded(), lutDigest: "lut:custom:wrong" } },
		];

		for (const bad of badPayloads) {
			// Dropping onto C must NEVER borrow C's old invert or overwrite C
			executeDrop({ target: { trackIndex: 0, isNewTrack: false, insertPosition: null, xPosition: 0, targetElement: clipC }, dragData: bad });
			expect(colorDef.colorLutTextureId(readClip(clipC).effects![0].params)).toBe(invertDigest);
			// Dropping onto blank space must create ZERO layers
			executeDrop({ target: { trackIndex: 0, isNewTrack: true, insertPosition: "above", xPosition: 0, targetElement: null }, dragData: bad });
			expect(editor.scenes.getActiveScene().tracks.overlay).toHaveLength(0);
		}
	});
});

describe("FX-02: truthful thumbnails for imported looks", () => {
	test("distinct cubes produce distinct keys and pixels, identity matches original, and failed parse reports unavailable", () => {
		const contrastData = encodeCube(buildCube((r, g, b) => [r > 0.5 ? 1 : 0, g > 0.5 ? 1 : 0, b > 0.5 ? 1 : 0], 33));
		const invertData = makeInvertLutEncoded();
		const identityData = makeIdentityLutEncoded();

		const descContrast = adjustmentView.buildLookThumbnailDescriptor({ id: "custom", lutData: contrastData });
		const descInvert = adjustmentView.buildLookThumbnailDescriptor({ id: "custom", lutData: invertData });
		const descContrastAgain = adjustmentView.buildLookThumbnailDescriptor({ id: "custom", lutData: contrastData });
		const descBroken = adjustmentView.buildLookThumbnailDescriptor({ id: "custom", lutData: "corrupt-cube" });

		expect(descContrast.unavailable).toBe(false);
		expect(descInvert.unavailable).toBe(false);
		expect(descContrast.key).not.toBe(descInvert.key);
		expect(descContrastAgain.key).toBe(descContrast.key); // returning to first cube reuses key
		expect(descBroken.unavailable).toBe(true);

		const samplePatch = new Uint8ClampedArray([
			64, 128, 192, 255,
			200, 40, 20, 255,
		]);

		const pxContrast = adjustmentView.applyLookToRgbaPixels({ id: "custom", source: samplePatch, lutData: contrastData })!;
		const pxInvert = adjustmentView.applyLookToRgbaPixels({ id: "custom", source: samplePatch, lutData: invertData })!;
		const pxIdentity = adjustmentView.applyLookToRgbaPixels({ id: "custom", source: samplePatch, lutData: identityData })!;
		const pxBroken = adjustmentView.applyLookToRgbaPixels({ id: "custom", source: samplePatch, lutData: "corrupt-cube" });

		expect(pxContrast).not.toEqual(pxInvert);
		expect(pxInvert[0]).toBe(255 - 64);
		expect(pxInvert[1]).toBe(255 - 128);
		expect(pxInvert[2]).toBe(255 - 192);
		expect(pxInvert[3]).toBe(255);
		// Identity cube matches original within 1 code value
		for (let i = 0; i < samplePatch.length; i++) {
			expect(Math.abs(pxIdentity[i] - samplePatch[i])).toBeLessThanOrEqual(1);
		}
		expect(pxBroken).toBeNull();
	});
});

describe("FX-03: unify filter replacement across disabled clips and layers", () => {
	test("a saved FX layer with a secondary color stage reopens at its real settings and edits/bypasses that same stage", async () => {
		const { editor, readLayer } = createEditorFixture();
		const layer = elements.buildEffectElement({ effectType: "studio.sharpen", startTime: 0 as never });
		editor.timeline.insertElement({ placement: { mode: "auto", trackType: "effect", newTrack: true }, element: layer });
		const row = editor.scenes.getActiveScene().tracks.overlay[0];
		const ref = { trackId: row.id, elementId: row.elements[0].id };
		const grainId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grain", params: { amount: 0.35 } });
		const lutData = makeSwapLutEncoded();
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: colorDef.COLOR_EFFECT_TYPE, params: { look: "custom", lutData, lutName: "RB Swap", exposure: 0.5 } });
		const sharpId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.sharpen" });
		editor.timeline.toggleClipEffect({ ...ref, effectId: sharpId });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: colorId, paramKey: "exposure", time: 0 as never, value: 0.2 });
		editor.timeline.removeClipEffect({ ...ref, effectId: ref.elementId });
		editor.timeline.reorderClipEffects({ ...ref, fromIndex: 1, toIndex: 0 });
		const before = readLayer(ref);
		const { storageService } = await import("@/services/storage/service");
		const persisted = JSON.stringify(storageService.serializeProject({ project: { ...editor.project.getActive(), scenes: editor.scenes.getScenes() } }));
		const reopened = storageService.deserializeProject({ serializedProject: JSON.parse(persisted) });
		const { EditorCore } = core;
		EditorCore.reset();
		const cold = EditorCore.getInstance();
		cold.save.stop();
		cold.project.setActiveProject({ project: reopened });
		cold.scenes.setScenes({ scenes: reopened.scenes, activeSceneId: reopened.currentSceneId });
		cold.selection.setSelectedElements({ elements: [ref] });
		const read = () => cold.timeline.getElementsWithTracks({ elements: [ref] })[0].element as EffectElement;
		expect(read().effects).toEqual(before.effects);
		expect(read().animations).toEqual(before.animations);
		expect(read().effects?.map(effect => effect.id)).toEqual([colorId, grainId, sharpId]);
		const target = adjustmentView.resolveTarget()!;
		expect(adjustmentView.targetParams(target)).toMatchObject({ look: "custom", exposure: 0.5, lutName: "RB Swap" });
		const { selectedTargets, gradeOf } = await import("@/colour/grade/clipboard");
		expect(selectedTargets()).toEqual([target]);
		expect(gradeOf(target).color).toMatchObject({ look: "custom", exposure: 0.5 });
		const { buildScene } = await import("@/services/renderer/scene-builder");
		const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
		const rendered = (tracks: import("@/timeline").SceneTracks, isPreview: boolean) => buildScene({ tracks, mediaAssets: [],
			duration: cold.timeline.getTotalDuration(), canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" }, isPreview })
			.children.filter(node => node instanceof EffectLayerNode).map(node => node.params);
		const tracks = cold.scenes.getActiveScene().tracks;
		const preview = rendered(tracks, true), exported = rendered(tracks, false);
		expect(preview).toEqual(exported);
		expect(preview.map(n => n.effectId)).toEqual([colorId, grainId]);
		expect(preview[0].effectParams.lutData).toBe(lutData);
		const { CanvasRenderer } = await import("@/services/renderer/canvas-renderer");
		const { resolveRenderTree } = await import("@/services/renderer/resolve");
		const renderer = new CanvasRenderer({ width: 640, height: 360, fps: { numerator: 30, denominator: 1 } });
		const resolve = async (isPreview: boolean) => {
			const tree = buildScene({ tracks, mediaAssets: [], duration: cold.timeline.getTotalDuration(), canvasSize: { width: 640, height: 360 },
				background: { type: "color", color: "#000" }, isPreview });
			await resolveRenderTree({ node: tree, renderer, time: 0 as never });
			return tree.children.filter(node => node instanceof EffectLayerNode).map(node => node.resolved?.passes);
		};
		const previewPasses = await resolve(true);
		expect(previewPasses).toEqual(await resolve(false));
		expect(previewPasses[0]?.flatMap(pass => pass.textures ?? [])).toContain(customLutTextureId(lutData));
		expect(previewPasses[1]?.length).toBeGreaterThan(0);
		expect(rendered(adjustmentView.withColorBypassed(tracks, target), true).map(n => n.effectId)).toEqual([grainId]);
		expect(read().effects?.[0].enabled).toBe(true); // compare must not write a bypass into the saved project
		adjustmentView.applyParams(target, { ...adjustmentView.targetParams(target), contrast: 14 });
		expect(read().effectType).toBeNull();
		expect(read().effects?.[0]).toMatchObject({ id: colorId, params: { contrast: 14 } });
		expect(read().effects?.[1]).toEqual(before.effects?.[1]);
		expect(adjustmentView.resetColorTarget({ ...ref, scope: "basic" })).toBe(true);
		expect(read().effectType).toBeNull();
		expect(read().effects?.[0]).toMatchObject({ id: colorId, params: { contrast: 0, exposure: 0, look: "custom" } });
		expect(Object.keys(read().animations ?? {})).not.toContain(`effects.${colorId}.params.exposure`);
		cold.command.undo();
		expect(read().animations).toEqual(before.animations);
	});

	test("replacing a look after removing the primary FX reuses the surviving color effect instead of grading twice", async () => {
		const { editor, readLayer } = createEditorFixture();
		const layer = elements.buildEffectElement({ effectType: "studio.sharpen", startTime: 0 as never });
		editor.timeline.insertElement({ placement: { mode: "auto", trackType: "effect", newTrack: true }, element: layer });
		const row = editor.scenes.getActiveScene().tracks.overlay[0];
		const ref = { trackId: row.id, elementId: row.elements[0].id };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: colorDef.COLOR_EFFECT_TYPE, params: { look: "night", exposure: 0.5 } });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: colorId, paramKey: "exposure", time: 0 as never, value: 0.2 });
		editor.timeline.removeClipEffect({ ...ref, effectId: ref.elementId });
		const before = readLayer(ref);
		expect(before.effectType).toBeNull();
		expect(before.effects).toHaveLength(1);
		expect(Object.keys(before.animations ?? {})).toContain(`effects.${colorId}.params.exposure`);
		expect(adjustmentView.applyLookTransaction({ targetRefs: [ref], selection: { kind: "builtin", lookId: "tealOrange" } }).changed).toBe(1);
		const after = readLayer(ref);
		expect(after.effectType).toBeNull();
		expect(after.effects).toHaveLength(1);
		expect(after.effects![0]).toMatchObject({ id: colorId, type: colorDef.COLOR_EFFECT_TYPE, params: { look: "tealOrange", exposure: 0.5 } });
		expect(after.animations).toEqual(before.animations);
		const { buildScene } = await import("@/services/renderer/scene-builder");
		const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
		for (const isPreview of [true, false]) {
			const scene = buildScene({ tracks: editor.scenes.getActiveScene().tracks, mediaAssets: [], duration: editor.timeline.getTotalDuration(),
				canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" }, isPreview });
			const fx = scene.children.filter(node => node instanceof EffectLayerNode);
			expect(fx.map(node => node.params.effectType)).toEqual([colorDef.COLOR_EFFECT_TYPE]);
			expect(fx[0].params.animation?.effectId).toBe(colorId);
		}
		editor.command.undo();
		expect(readLayer(ref)).toEqual(before);
	});

	test("applying a filter tile to a selected non-color FX layer keeps its primary effect and edits one secondary look", () => {
		const { editor, readLayer } = createEditorFixture();
		const sharpen = elements.buildEffectElement({ effectType: "studio.sharpen", startTime: 0 as never });
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", newTrack: true },
			element: { ...sharpen, primaryEffectEnabled: false, params: { ...sharpen.params, amount: 0.75 } },
		});
		const row = editor.scenes.getActiveScene().tracks.overlay[0];
		const ref = { trackId: row.id, elementId: row.elements[0].id };
		editor.selection.setSelectedElements({ elements: [ref] });
		const before = readLayer(ref);
		const apply = (lookId: "night" | "tealOrange") => adjustmentView.applyLookTransaction({
			targetRefs: editor.selection.getSelectedElements(), selection: { kind: "builtin", lookId },
		});
		expect(apply("night")).toMatchObject({ status: "applied", changed: 1, rejected: 0 });
		const withNight = readLayer(ref);
		expect(withNight).toMatchObject({ effectType: "studio.sharpen", primaryEffectEnabled: false, params: before.params });
		expect(withNight.effects).toHaveLength(1);
		expect(withNight.effects![0]).toMatchObject({ type: colorDef.COLOR_EFFECT_TYPE, params: { look: "night" } });
		expect(apply("tealOrange")).toMatchObject({ status: "applied", changed: 1, rejected: 0 });
		expect(readLayer(ref).effects).toHaveLength(1);
		expect(readLayer(ref).effects![0]).toMatchObject({ id: withNight.effects![0].id, params: { look: "tealOrange" } });
		expect(editor.scenes.getActiveScene().tracks.overlay).toHaveLength(1);
		editor.command.undo();
		expect(readLayer(ref)).toEqual(withNight);
		editor.command.undo();
		expect(readLayer(ref)).toEqual(before);
	});

	test("disabled filter row, globally bypassed color effect, and bypassed adjustment layer yield identical effective state across apply & drag-drop", () => {
		const { editor, addClip, readClip, readLayer } = createEditorFixture();
		const clip1 = addClip("Clip1", 0);
		const clip2 = addClip("Clip2", 4);

		// Setup identical initial state on Clip1 (Filters/Inspector apply) & Clip2 (drag-drop AddClipEffectCommand):
		// exposure +0.50, look warmPhone, grade node after color, filter row disabled
		for (const ref of [clip1, clip2]) {
			editor.timeline.addClipEffect({ ...ref, effectType: "studio.grade" });
			const colorId = editor.timeline.addClipEffect({
				...ref,
				effectType: colorDef.COLOR_EFFECT_TYPE,
				params: { exposure: 0.5, look: "warmPhone" },
			});
			editor.timeline.toggleClipEffect({ ...ref, effectId: colorId, scope: "filter" });
		}
		const clip1IdBefore = readClip(clip1).effects![0].id;
		const clip2IdBefore = readClip(clip2).effects![0].id;

		// Replace via centralized applyLookTransaction (double-click / + / inspector)
		adjustmentView.applyLookTransaction({
			targetRefs: [clip1],
			selection: { kind: "builtin", lookId: "bwContrast" },
		});
		// Replace via AddClipEffectCommand (drag-drop)
		editor.timeline.addClipEffect({
			...clip2,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { look: "bwContrast" },
		});

		const c1 = readClip(clip1).effects!;
		const c2 = readClip(clip2).effects!;
		expect(c1.map((e) => e.type)).toEqual(["studio.color", "studio.grade"]);
		expect(c2.map((e) => e.type)).toEqual(["studio.color", "studio.grade"]);
		expect(c1[0].id).toBe(clip1IdBefore);
		expect(c2[0].id).toBe(clip2IdBefore);
		expect(c1[0].enabled).toBe(true);
		expect(c2[0].enabled).toBe(true);
		expect(colorDef.colorComponentEnabled(c1[0].params, "filter")).toBe(true);
		expect(colorDef.colorComponentEnabled(c2[0].params, "filter")).toBe(true);
		expect(colorDef.colorComponentEnabled(c1[0].params, "adjustment")).toBe(true);
		expect(colorDef.colorComponentEnabled(c2[0].params, "adjustment")).toBe(true);
		expect(colorDef.colorLutTextureId(c1[0].params)).toBe("lut:look:bwContrast");
		expect(colorDef.colorLutTextureId(c2[0].params)).toBe("lut:look:bwContrast");

		// Undo restores both bypass flags and previous LUT in 1 step
		editor.command.undo();
		expect(readClip(clip2).effects![0].params.look).toBe("warmPhone");
		expect(colorDef.colorComponentEnabled(readClip(clip2).effects![0].params, "filter")).toBe(false);

		// Globally bypassed color effect: restoring filter MUST keep disabled sibling adjustment disabled
		const clip3 = addClip("Clip3", 8);
		const color3Id = editor.timeline.addClipEffect({
			...clip3,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { exposure: 0.5, look: "warmPhone", lookIntensity: 0 },
		});
		editor.timeline.toggleClipEffect({ ...clip3, effectId: color3Id, scope: "effect" });
		expect(readClip(clip3).effects![0].enabled).toBe(false);

		editor.timeline.addClipEffect({
			...clip3,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { look: "tealOrange" },
		});
		const c3 = readClip(clip3).effects![0];
		expect(c3.enabled).toBe(true);
		expect(colorDef.colorComponentEnabled(c3.params, "filter")).toBe(true);
		expect(colorDef.colorComponentEnabled(c3.params, "adjustment")).toBe(false); // stays disabled!
		expect(c3.params.look).toBe("tealOrange");
		expect(c3.params.lookIntensity).toBe(0); // intentional zero intensity preserved!
		editor.command.undo();
		expect(readClip(clip3).effects![0].enabled).toBe(false);
		expect(readClip(clip3).effects![0].params.look).toBe("warmPhone");

		// Bypassed adjustment layer: applying look via drag-drop re-enables primary filter, keeps adjustment bypassed, no duplicate effect
		const builtLayer = elements.buildEffectElement({ effectType: colorDef.COLOR_EFFECT_TYPE, startTime: 0 as never });
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", newTrack: true },
			element: { ...builtLayer, name: "Adj", primaryEffectEnabled: false, params: { ...builtLayer.params, exposure: 0.5, look: "warmPhone" } },
		});
		const layerTrack = editor.scenes.getActiveScene().tracks.overlay[0];
		const layerRef = { trackId: layerTrack.id, elementId: layerTrack.elements[0].id };
		editor.timeline.addClipEffect({ ...layerRef, effectType: colorDef.COLOR_EFFECT_TYPE, params: { look: "night" } });
		const layerAfter = readLayer(layerRef);
		expect(layerAfter.primaryEffectEnabled).toBe(true);
		expect(layerAfter.params.look).toBe("night");
		expect(colorDef.colorComponentEnabled(layerAfter.params, "filter")).toBe(true);
		expect(colorDef.colorComponentEnabled(layerAfter.params, "adjustment")).toBe(false);
		expect(layerAfter.effects ?? []).toHaveLength(0);
		editor.command.undo();
		expect(readLayer(layerRef).primaryEffectEnabled).toBe(false);
		expect(readLayer(layerRef).params.look).toBe("warmPhone");
	});
});

describe("FX-04: animation-aware Color reset", () => {
	test("Basic reset clears exposure/contrast values & keyframes while leaving lookIntensity keys and sibling effects intact", () => {
		const { editor, addClip, readClip } = createEditorFixture();
		const clipRef = addClip("ClipA", 0);

		const colorId = editor.timeline.addClipEffect({
			...clipRef,
			effectType: colorDef.COLOR_EFFECT_TYPE,
			params: { exposure: 0, contrast: 15, look: "warmPhone", lookIntensity: 80 },
		});
		// Disable filter component to verify reset preserves disabled component intact
		editor.timeline.toggleClipEffect({ ...clipRef, effectId: colorId, scope: "filter" });
		const grainId = editor.timeline.addClipEffect({
			...clipRef,
			effectType: "studio.grain",
			params: { amount: 0.42 },
		});

		// Add exposure keyframes at 0s (+1.2) and 1s (-0.8) with neutral base exposure = 0
		editor.timeline.upsertEffectParamKeyframe({ ...clipRef, effectId: colorId, paramKey: "exposure", time: 0 as never, value: 1.2 });
		editor.timeline.upsertEffectParamKeyframe({ ...clipRef, effectId: colorId, paramKey: "exposure", time: S as never, value: -0.8 });
		// Separate animated lookIntensity & grain amount
		editor.timeline.upsertEffectParamKeyframe({ ...clipRef, effectId: colorId, paramKey: "lookIntensity", time: 0 as never, value: 30 });
		editor.timeline.upsertEffectParamKeyframe({ ...clipRef, effectId: grainId, paramKey: "amount", time: 0 as never, value: 0.7 });

		const expPath = animation.buildEffectParamPath({ effectId: colorId, paramKey: "exposure" });
		const lookIntPath = animation.buildEffectParamPath({ effectId: colorId, paramKey: "lookIntensity" });
		const grainPath = animation.buildEffectParamPath({ effectId: grainId, paramKey: "amount" });

		// Even with neutral base exposure = 0 and contrast = 0, animated exposure makes basic group dirty
		const before = readClip(clipRef);
		expect(colorDef.isColorGroupDirty("basic", { exposure: 0, contrast: 0 }, { effectId: colorId, animations: before.animations })).toBe(true);
		expect(colorDef.isColorGroupAnimated("basic", { effectId: colorId, animations: before.animations })).toBe(true);

		// Select keyframes on both exposure and lookIntensity
		const expKfId = (before.animations![expPath] as { keys: Array<{ id: string }> }).keys[0].id;
		const lookKfId = (before.animations![lookIntPath] as { keys: Array<{ id: string }> }).keys[0].id;
		editor.selection.setSelectedKeyframes({
			keyframes: [
				{ ...clipRef, propertyPath: expPath, keyframeId: expKfId },
				{ ...clipRef, propertyPath: lookIntPath, keyframeId: lookKfId },
			],
		});

		const grainBeforeJson = JSON.stringify(before.effects!.find((e) => e.id === grainId));
		const grainAnimBeforeJson = JSON.stringify(before.animations![grainPath]);

		// Reset Basic group
		expect(adjustmentView.resetColorTarget({ ...clipRef, scope: "basic", clearKeyframes: true })).toBe(true);
		const afterBasic = readClip(clipRef);
		const colorAfterBasic = afterBasic.effects!.find((e) => e.id === colorId)!;
		expect(colorAfterBasic.params.exposure).toBe(0);
		expect(colorAfterBasic.params.contrast).toBe(0);
		expect(afterBasic.animations?.[expPath]).toBeUndefined();
		// Scrubbing through former keyframe times resolves to neutral 0 everywhere
		for (const t of [0, S / 2, S]) {
			const resolved = animation.resolveEffectParamsAtTime({
				effectId: colorId,
				params: colorAfterBasic.params,
				animations: afterBasic.animations,
				localTime: t,
			});
			expect(resolved.exposure).toBe(0);
			expect(resolved.contrast).toBe(0);
		}
		// lookIntensity keyframes, filterEnabled: false, and grain node remain untouched
		expect(afterBasic.animations?.[lookIntPath]).toBeDefined();
		expect(colorAfterBasic.params.filterEnabled).toBe(false);
		expect(JSON.stringify(afterBasic.effects!.find((e) => e.id === grainId))).toBe(grainBeforeJson);
		expect(JSON.stringify(afterBasic.animations![grainPath])).toBe(grainAnimBeforeJson);
		// Stale exposure keyframe selection was pruned; lookIntensity selection remained
		expect(editor.selection.getSelectedKeyframes().map((k) => k.propertyPath)).toEqual([lookIntPath]);

		// Reset All clears remaining targeted color keys only, preserves disabled component & grain
		expect(adjustmentView.resetColorTarget({ ...clipRef, scope: "all", clearKeyframes: true })).toBe(true);
		const afterAll = readClip(clipRef);
		expect(afterAll.animations?.[lookIntPath]).toBeUndefined();
		expect(afterAll.animations?.[grainPath]).toBeDefined();
		expect(afterAll.effects!.find((e) => e.id === colorId)!.params.filterEnabled).toBe(false);
		expect(JSON.stringify(afterAll.effects!.find((e) => e.id === grainId))).toBe(grainBeforeJson);
		expect(JSON.stringify(afterAll.animations![grainPath])).toBe(grainAnimBeforeJson);
		expect(editor.selection.getSelectedKeyframes()).toEqual([]);

		// Undo twice restores original model and resolved animated values
		editor.command.undo();
		editor.command.undo();
		const undone = readClip(clipRef);
		expect(undone.animations?.[expPath]).toBeDefined();
		expect(
			animation.resolveEffectParamsAtTime({
				effectId: colorId,
				params: undone.effects!.find((e) => e.id === colorId)!.params,
				animations: undone.animations,
				localTime: 0,
			}).exposure,
		).toBe(1.2);

		// Redo reproduces reset state (model + pruned selection & anchor, RF-07)
		editor.command.redo();
		expect(readClip(clipRef).animations?.[expPath]).toBeUndefined();
		expect(readClip(clipRef).animations?.[lookIntPath]).toBeDefined();
		expect(editor.selection.getSelectedKeyframes().map((k) => k.propertyPath)).toEqual([lookIntPath]);
		expect(editor.selection.getKeyframeSelectionAnchor()).toBeNull();
	});

	test("RF-07: repeated Undo/Redo of Color Reset keeps selection and anchor synchronized with deleted/restored keyframes", () => {
		const { editor, addClip, readClip } = createEditorFixture();
		const clipRef = addClip("Clip-RF07", 0);

		const res = adjustmentView.applyLookTransaction({
			targetRefs: [clipRef],
			selection: { kind: "builtin", lookId: "night" },
		});
		expect(res.status).toBe("applied");

		const colorId = readClip(clipRef).effects!.find((e) => e.type === colorDef.COLOR_EFFECT_TYPE)!.id;
		editor.timeline.upsertEffectParamKeyframe({ ...clipRef, effectId: colorId, paramKey: "exposure", time: 0 as never, value: 1.5 });
		editor.timeline.upsertEffectParamKeyframe({ ...clipRef, effectId: colorId, paramKey: "lookIntensity", time: 0 as never, value: 55 });

		const expPath = animation.buildEffectParamPath({ effectId: colorId, paramKey: "exposure" });
		const lookPath = animation.buildEffectParamPath({ effectId: colorId, paramKey: "lookIntensity" });
		const expChannel = readClip(clipRef).animations![expPath] as { keys: Array<{ id: string }> };
		const lookChannel = readClip(clipRef).animations![lookPath] as { keys: Array<{ id: string }> };
		const kExp = { ...clipRef, propertyPath: expPath, keyframeId: expChannel.keys[0].id };
		const kLook = { ...clipRef, propertyPath: lookPath, keyframeId: lookChannel.keys[0].id };

		// Case 1: anchor sits on deleted Basic key (exposure)
		editor.selection.setSelectedKeyframes({ keyframes: [kExp, kLook], anchorKeyframe: kExp });
		expect(adjustmentView.resetColorTarget({ ...clipRef, scope: "basic" })).toBe(true);

		const snapshotState = () => ({
			hasExp: Boolean(readClip(clipRef).animations?.[expPath]),
			hasLook: Boolean(readClip(clipRef).animations?.[lookPath]),
			selected: editor.selection.getSelectedKeyframes().map((k) => k.propertyPath),
			anchor: editor.selection.getKeyframeSelectionAnchor()?.propertyPath ?? null,
		});

		expect(snapshotState()).toEqual({ hasExp: false, hasLook: true, selected: [lookPath], anchor: null });

		// Three full Undo/Redo cycles must preserve exact model, selection, and anchor every time
		for (let cycle = 0; cycle < 3; cycle++) {
			editor.command.undo();
			expect(snapshotState()).toEqual({ hasExp: true, hasLook: true, selected: [expPath, lookPath], anchor: expPath });
			editor.command.redo();
			expect(snapshotState()).toEqual({ hasExp: false, hasLook: true, selected: [lookPath], anchor: null });
		}

		// Case 2: anchor sits on kept LUT key (lookIntensity) -> Reset Basic keeps anchor intact through Undo/Redo
		editor.command.undo();
		editor.selection.setSelectedKeyframes({ keyframes: [kExp, kLook], anchorKeyframe: kLook });
		expect(adjustmentView.resetColorTarget({ ...clipRef, scope: "basic" })).toBe(true);
		expect(snapshotState()).toEqual({ hasExp: false, hasLook: true, selected: [lookPath], anchor: lookPath });
		editor.command.undo();
		expect(snapshotState()).toEqual({ hasExp: true, hasLook: true, selected: [expPath, lookPath], anchor: lookPath });
		editor.command.redo();
		expect(snapshotState()).toEqual({ hasExp: false, hasLook: true, selected: [lookPath], anchor: lookPath });
	});
});

describe("FX-05: avoid applying stale asynchronous LUT or preset", () => {
	test("newer import supersedes slower older import on same target", () => {
		const { addClip, readClip } = createEditorFixture();
		const clipA = addClip("A", 0);
		const swapData = makeSwapLutEncoded();
		const invertData = makeInvertLutEncoded();
		const swapSel = colorDef.resolveLookSelection({ look: "custom", lutData: swapData, lutName: "Swap" })!;
		const invertSel = colorDef.resolveLookSelection({ look: "custom", lutData: invertData, lutName: "Invert" })!;

		// Start slow import A, then newer import B before A settles
		const ctxA = adjustmentView.beginAsyncLookOperation([clipA]);
		const ctxB = adjustmentView.beginAsyncLookOperation([clipA]);

		const resB = adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: invertSel, asyncContext: ctxB });
		expect(resB.status).toBe("applied");
		expect(resB.changed).toBe(1);

		// Now slower A settles -> must be rejected as stale, leaving B intact!
		const resA = adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: swapSel, asyncContext: ctxA });
		expect(resA.status).toBe("stale");
		expect(resA.changed).toBe(0);
		expect(readClip(clipA).effects![0].params.lutName).toBe("Invert");
	});

	test("RF-08: per-target and session revision guards block overlapping [A] vs [A,B], [A,B] vs [B]/[B,C], sync edits, and scene/session switches while allowing non-overlapping imports", () => {
		const { editor, addClip, readClip } = createEditorFixture("proj-rf08");
		const clipA = addClip("A", 0);
		const clipB = addClip("B", 4);
		const clipC = addClip("C", 8);

		// 1. Overlapping [A] -> [A, B]: newer [A,B] wins, stale [A] adds zero history step
		const opA = adjustmentView.beginAsyncLookOperation([clipA]);
		const opAB = adjustmentView.beginAsyncLookOperation([clipA, clipB]);
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipA, clipB], selection: { kind: "builtin", lookId: "night" }, asyncContext: opAB }).status,
		).toBe("applied");
		const depthAfterAB = editor.command.depth();
		const staleA = adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: { kind: "builtin", lookId: "warmPhone" }, asyncContext: opA });
		expect(staleA.status).toBe("stale");
		expect(staleA.changed).toBe(0);
		expect(staleA.staleRefs?.map((r) => r.elementId)).toEqual([clipA.elementId]);
		expect(editor.command.depth()).toBe(depthAfterAB);
		expect(readClip(clipA).effects![0].params.look).toBe("night");
		expect(readClip(clipB).effects![0].params.look).toBe("night");

		// 2. Partially stale [A, B] -> [B]: B keeps newer look, stale [A, B] rejected cleanly without spurious history step
		const opAB2 = adjustmentView.beginAsyncLookOperation([clipA, clipB]);
		const opBOnly = adjustmentView.beginAsyncLookOperation([clipB]);
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipB], selection: { kind: "builtin", lookId: "clean" }, asyncContext: opBOnly }).status,
		).toBe("applied");
		const depthAfterBOnly = editor.command.depth();
		const staleAB2 = adjustmentView.applyLookTransaction({
			targetRefs: [clipA, clipB],
			selection: { kind: "builtin", lookId: "pastel" },
			asyncContext: opAB2,
		});
		expect(staleAB2.status).toBe("stale");
		expect(staleAB2.changed).toBe(0);
		expect(staleAB2.staleRefs?.map((r) => r.elementId)).toEqual([clipB.elementId]);
		expect(editor.command.depth()).toBe(depthAfterBOnly);
		expect(readClip(clipA).effects![0].params.look).toBe("night");
		expect(readClip(clipB).effects![0].params.look).toBe("clean");

		// 3. Partially overlapping [A, B] -> [B, C]: B & C keep newer look, stale [A, B] rejected
		const opAB3 = adjustmentView.beginAsyncLookOperation([clipA, clipB]);
		const opBC = adjustmentView.beginAsyncLookOperation([clipB, clipC]);
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipB, clipC], selection: { kind: "builtin", lookId: "tealOrange" }, asyncContext: opBC }).status,
		).toBe("applied");
		const depthAfterBC = editor.command.depth();
		const staleAB3 = adjustmentView.applyLookTransaction({
			targetRefs: [clipA, clipB],
			selection: { kind: "builtin", lookId: "film90s" },
			asyncContext: opAB3,
		});
		expect(staleAB3.status).toBe("stale");
		expect(staleAB3.staleRefs?.map((r) => r.elementId)).toEqual([clipB.elementId]);
		expect(editor.command.depth()).toBe(depthAfterBC);
		expect(readClip(clipB).effects![0].params.look).toBe("tealOrange");
		expect(readClip(clipC).effects![0].params.look).toBe("tealOrange");

		// 4. Non-overlapping [A] and [C]: BOTH succeed in reverse settlement order!
		const opOnlyA = adjustmentView.beginAsyncLookOperation([clipA]);
		const opOnlyC = adjustmentView.beginAsyncLookOperation([clipC]);
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipC], selection: { kind: "builtin", lookId: "juicy" }, asyncContext: opOnlyC }).status,
		).toBe("applied");
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: { kind: "builtin", lookId: "coolTech" }, asyncContext: opOnlyA }).status,
		).toBe("applied");
		expect(readClip(clipA).effects![0].params.look).toBe("coolTech");
		expect(readClip(clipC).effects![0].params.look).toBe("juicy");

		// 5. Synchronous built-in Apply during pending async import supersedes the pending import
		const pendingA = adjustmentView.beginAsyncLookOperation([clipA]);
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: { kind: "builtin", lookId: "bwContrast" } }).status,
		).toBe("applied");
		expect(
			adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: { kind: "builtin", lookId: "warmPhone" }, asyncContext: pendingA }).status,
		).toBe("stale");
		expect(readClip(clipA).effects![0].params.look).toBe("bwContrast");

		// 6. Scene switch within same project -> context-changed
		const pendingBeforeSceneSwitch = adjustmentView.beginAsyncLookOperation([clipA]);
		const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
		const secondScene = buildDefaultScene({ name: "Scene 2", isMain: false });
		editor.scenes.setScenes({
			scenes: [...editor.scenes.getScenes(), secondScene],
			activeSceneId: secondScene.id,
		});
		expect(
			adjustmentView.applyLookTransaction({
				targetRefs: [clipA],
				selection: { kind: "builtin", lookId: "warmPhone" },
				asyncContext: pendingBeforeSceneSwitch,
			}).status,
		).toBe("context-changed");

		// 7. Closing & reopening the SAME project ID advances sessionRevision -> context-changed
		const activeProject = editor.project.getActive();
		const pendingBeforeClose = adjustmentView.beginAsyncLookOperation([clipA]);
		editor.project.closeProject();
		editor.project.setActiveProject({ project: activeProject });
		editor.scenes.setScenes({ scenes: activeProject.scenes, activeSceneId: secondScene.id });
		expect(
			adjustmentView.applyLookTransaction({
				targetRefs: [clipA],
				selection: { kind: "builtin", lookId: "warmPhone" },
				asyncContext: pendingBeforeClose,
			}).status,
		).toBe("context-changed");
	});

	test("project switch, deleted target, and locked track produce zero mutation and zero history step", () => {
		const { editor, addClip } = createEditorFixture("proj-A");
		const clipA = addClip("A", 0);
		const sel = colorDef.resolveLookSelection({ look: "custom", lutData: makeSwapLutEncoded(), lutName: "Swap" })!;

		// 1. Deleted target
		const ctxDeleted = adjustmentView.beginAsyncLookOperation([clipA]);
		editor.timeline.deleteElements({ elements: [clipA] });
		const historyBeforeDeleteCheck = editor.command.canUndo();
		const deletedResult = adjustmentView.applyLookTransaction({ targetRefs: [clipA], selection: sel, asyncContext: ctxDeleted });
		expect(deletedResult.status).toBe("empty");
		expect(deletedResult.changed).toBe(0);
		expect(deletedResult.rejected).toBe(1);
		expect(editor.command.canUndo()).toBe(historyBeforeDeleteCheck);

		// 2. Locked track
		const clipB = addClip("B", 4);
		const ctxLocked = adjustmentView.beginAsyncLookOperation([clipB]);
		const sceneNow = editor.scenes.getActiveScene();
		editor.timeline.updateTracks({
			...sceneNow.tracks,
			main: { ...sceneNow.tracks.main, locked: true },
		});
		const lockedResult = adjustmentView.applyLookTransaction({ targetRefs: [clipB], selection: sel, asyncContext: ctxLocked });
		expect(lockedResult.status).toBe("empty");
		expect(lockedResult.changed).toBe(0);
		expect(lockedResult.rejected).toBe(1);

		// 3. Unlock track, then switch project during pending import -> zero cross-project mutation
		editor.timeline.updateTracks({
			...sceneNow.tracks,
			main: { ...sceneNow.tracks.main, locked: false },
		});
		const clipC = addClip("C", 8);
		const ctxProjectA = adjustmentView.beginAsyncLookOperation([clipC]);
		const projB = createEditorFixture("proj-B");
		const clipOther = projB.addClip("Other", 0);
		const crossResult = adjustmentView.applyLookTransaction({
			targetRefs: [clipOther],
			selection: sel,
			asyncContext: ctxProjectA,
		});
		expect(crossResult.status).toBe("context-changed");
		expect(crossResult.changed).toBe(0);
		expect(projB.readClip(clipOther).effects ?? []).toHaveLength(0);
	});

	test("partially supported preset reports exact applied and skipped counts in EN and RU, and zero-effect preset creates no history", () => {
		const { editor, addClip, readClip } = createEditorFixture();
		const clipA = addClip("A", 0);

		const partialLook: StudioLook = {
			id: "preset-1",
			name: "Vintage Mix",
			effects: [
				{ type: "studio.grain", params: { amount: 0.3 } },
				{ type: "removed.legacy.effect", params: { foo: 1 } },
			],
			skipped: ["oldGlow"],
		};

		const result = adjustmentView.applyLookStackTransaction({ targetRef: clipA, look: partialLook });
		expect(result.status).toBe("applied");
		expect(result.changed).toBe(1);
		expect(result.skipped).toBe(2);
		expect(result.skippedNames).toEqual(["oldGlow", "removed.legacy.effect"]);
		expect(readClip(clipA).effects).toHaveLength(1);
		expect(readClip(clipA).effects![0].type).toBe("studio.grain");

		const enToast = adjustmentView.formatLookStackApplyToast(partialLook.name, result.changed, result.skippedNames, "en");
		const ruToast = adjustmentView.formatLookStackApplyToast(partialLook.name, result.changed, result.skippedNames, "ru");
		expect(enToast).toContain("1 effect");
		expect(enToast).toContain("skipped 2");
		expect(ruToast).toContain("применено: 1");
		expect(ruToast).toContain("пропущено: 2");

		// Fully unsupported preset must NOT mutate or push history
		const emptyResult = adjustmentView.applyLookStackTransaction({
			targetRef: clipA,
			look: { id: "preset-empty", name: "Unsupported", effects: [{ type: "missing.type", params: {} }], skipped: [] },
		});
		expect(emptyResult.status).toBe("empty");
		expect(emptyResult.changed).toBe(0);
		// Single undo removes `partialLook` immediately, proving emptyResult pushed zero history steps
		editor.command.undo();
		expect(readClip(clipA).effects ?? []).toHaveLength(0);
	});

	test("RF-09: mixed Grade + Grain + unknown preset via applyLookStack and applyGradeLook preserves all supported effects, reports exact EN/RU counts, and undoes atomically", async () => {
		const { editor, addClip, readClip } = createEditorFixture("proj-rf09");
		const clipA = addClip("Clip-Mixed", 0);

		// Pre-existing Color + Vignette stack on clipA
		editor.timeline.addClipEffect({ ...clipA, effectType: colorDef.COLOR_EFFECT_TYPE, params: { look: "night" } });
		editor.timeline.addClipEffect({ ...clipA, effectType: "studio.vignette", params: { amount: 0.4 } });
		const beforeTypes = readClip(clipA).effects!.map((e) => e.type);
		expect(beforeTypes).toEqual(["studio.color", "studio.vignette"]);

		const mixedPreset: StudioLook = {
			id: "mixed-grade-grain",
			name: "Cinema Mixed",
			effects: [
				{ type: "studio.grade", params: { gainM: 1.25 } },
				{ type: "studio.grain", params: { amount: 0.35 } },
				{ type: "removed.legacy.fx", params: { x: 1 } },
			],
			skipped: ["legacyGlow"],
		};

		const target = {
			kind: "clip" as const,
			trackId: clipA.trackId,
			element: readClip(clipA),
			effect: readClip(clipA).effects!.find((e) => e.type === colorDef.COLOR_EFFECT_TYPE) ?? null,
		};

		// Go through the real UI action `applyLookStack` (which routes Grade-containing presets to applyGradeLook)
		const result = await adjustmentView.applyLookStack(target, mixedPreset);
		expect(result).not.toBeNull();
		expect(result!.status).toBe("applied");
		expect(result!.changed).toBe(2);
		expect(result!.skipped).toBe(2);
		expect(result!.skippedNames).toEqual(["legacyGlow", "removed.legacy.fx"]);

		// Existing non-grade effect (vignette) stayed, Grade replaced old Color, and Grain was preserved!
		const afterEffects = readClip(clipA).effects!;
		expect(afterEffects.map((e) => e.type)).toEqual(["studio.vignette", "studio.grade", "studio.grain"]);
		expect(afterEffects.find((e) => e.type === "studio.grade")!.params.gainM).toBe(1.25);
		expect(afterEffects.find((e) => e.type === "studio.grain")!.params.amount).toBe(0.35);

		// Accurate EN & RU diagnostics name every skipped item and exact applied count
		const enMsg = adjustmentView.formatLookStackApplyToast(mixedPreset.name, result!.changed, result!.skippedNames, "en");
		const ruMsg = adjustmentView.formatLookStackApplyToast(mixedPreset.name, result!.changed, result!.skippedNames, "ru");
		expect(enMsg).toContain("2 effects");
		expect(enMsg).toContain("skipped 2: legacyGlow, removed.legacy.fx");
		expect(ruMsg).toContain("применено: 2");
		expect(ruMsg).toContain("пропущено: 2 (legacyGlow, removed.legacy.fx)");

		// Single Undo restores the EXACT original stack atomically (including Color, removing Grade & Grain)
		editor.command.undo();
		expect(readClip(clipA).effects!.map((e) => e.type)).toEqual(beforeTypes);
		// Redo brings back Grade + Grain cleanly
		editor.command.redo();
		expect(readClip(clipA).effects!.map((e) => e.type)).toEqual(["studio.vignette", "studio.grade", "studio.grain"]);

		// Counterexample: Color + Grade + Grain + unknown on a clip applies all 3 supported effects
		const { applyGradeLook } = await import("@/colour/grade/gallery/actions");
		const clipB = addClip("Clip-FullMix", 4);
		const targetB = { kind: "clip" as const, trackId: clipB.trackId, element: readClip(clipB), effect: null };
		const fullMixRes = applyGradeLook(
			targetB,
			{
				id: "full-mix",
				name: "Full Mix",
				effects: [
					{ type: colorDef.COLOR_EFFECT_TYPE, params: { exposure: 0.5 } },
					{ type: "studio.grade", params: { contrast: 1.15 } },
					{ type: "studio.grain", params: { amount: 0.25 } },
					{ type: "unknown.plugin", params: {} },
				],
				skipped: [],
			},
			{ silent: true },
		);
		expect(fullMixRes.status).toBe("applied");
		expect(fullMixRes.changed).toBe(3);
		expect(fullMixRes.skipped).toBe(1);
		expect(fullMixRes.skippedNames).toEqual(["unknown.plugin"]);
		expect(readClip(clipB).effects!.map((e) => e.type)).toEqual(["studio.color", "studio.grade", "studio.grain"]);

		// Counterexample: stale asyncContext is rejected without mutating clipB
		const staleCtx = adjustmentView.beginAsyncLookOperation([clipB]);
		adjustmentView.beginAsyncLookOperation([clipB]);
		const staleRes = applyGradeLook(targetB, mixedPreset, { asyncContext: staleCtx, silent: true });
		expect(staleRes.status).toBe("stale");
		expect(staleRes.changed).toBe(0);
		expect(readClip(clipB).effects!.map((e) => e.type)).toEqual(["studio.color", "studio.grade", "studio.grain"]);

		// Counterexample: adjustment layer with mixed Grade + Grain + unknown
		const layerEl = elements.buildEffectElement({
			effectType: colorDef.COLOR_EFFECT_TYPE,
			startTime: 0 as never,
		});
		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect", newTrack: true },
			element: layerEl,
		});
		const overlayTrack = editor.scenes.getActiveScene().tracks.overlay[0];
		const liveLayer = overlayTrack.elements[0] as EffectElement;
		const layerRes = applyGradeLook(
			{ kind: "layer", trackId: overlayTrack.id, element: liveLayer },
			mixedPreset,
			{ silent: true },
		);
		expect(layerRes.status).toBe("applied");
		expect(layerRes.changed).toBe(2);
		expect(layerRes.skipped).toBe(2);
		const updatedLayer = editor.scenes.getActiveScene().tracks.overlay[0].elements[0] as EffectElement;
		expect((updatedLayer.effects ?? []).map((e) => e.type)).toEqual(["studio.grade", "studio.grain"]);
	});
});

test.each(["clip", "layer"] as const)("ordinary Color Inspector displays and edits the same keyed exposure as Grading (%s)", async (kind) => {
	const { editor, addClip } = createEditorFixture("inspector-color");
	let ref: { trackId: string; elementId: string };
	let colorId: string;
	if (kind === "layer") {
		const layer = elements.buildEffectElement({ effectType: colorDef.COLOR_EFFECT_TYPE, startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const track = editor.scenes.getActiveScene().tracks.overlay[0];
		ref = { trackId: track.id, elementId: track.elements[0].id };
		colorId = ref.elementId;
		editor.timeline.updateClipEffectParams({ ...ref, effectId: colorId, params: { exposure: 0.3 } });
	} else {
		ref = addClip("Color" ,0);
		colorId = editor.timeline.addClipEffect({ ...ref, effectType: colorDef.COLOR_EFFECT_TYPE, params: { exposure: 0.3 } })!;
	}
	for (const [time,value] of [[0,0.5],[2*S,1.5]]) editor.timeline.upsertEffectParamKeyframe({
		...ref, effectId: colorId, paramKey: "exposure", time: time as never, value,
	});
	editor.playback.seek({ time: S as never });
	const read = () => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
	const target = () => adjustmentView.resolveElementColorTarget(ref.trackId, read())!;
	const React = await import("react");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { TooltipProvider } = await import("@/components/ui/tooltip");
	const shownExposure = () => {
		const markup = renderToStaticMarkup(React.createElement(TooltipProvider,null,React.createElement(adjustmentView.ColorControls,{ target: target() })));
		return Number(markup.match(/data-color-param="exposure"[\s\S]*?aria-valuenow="([^"]+)"/)?.[1]);
	};
	expect(shownExposure()).toBe(1);

	const before = read();
	const depth = editor.command.depth();
	const gesture = { current: null };
	const edit = adjustmentView.colourEdit(target(), gesture);
	edit.start();
	edit.preview({ exposure: 2.25 });
	expect(shownExposure()).toBe(2.25);
	expect(read()).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	const { cancelInteraction } = await import("@/editor/cancel-interaction");
	expect(cancelInteraction()).toBe(true);
	// Late pointer events after Escape must not recreate the cancelled key.
	edit.start();
	edit.preview({ exposure: 2.5 });
	edit.end();
	expect(shownExposure()).toBe(1);
	expect(read()).toEqual(before);
	expect(editor.command.depth()).toBe(depth);

	edit.start();
	edit.preview({ exposure: 2 });
	edit.preview({ contrast: 14 });
	edit.end();
	expect(shownExposure()).toBe(2);
	expect(adjustmentView.targetParams(target()).exposure).toBe(0.3);
	expect(adjustmentView.targetParams(target()).contrast).toBe(14);
	const current = read();
	const path = animation.buildEffectParamPath({ effectId: colorId, paramKey: "exposure" });
	const frames = (current.animations?.[path] as { keys: { time: number; value: number; id: string }[] }).keys;
	expect(frames.map(k => [k.time, k.value])).toEqual([[0, 0.5], [S, 2], [2 * S, 1.5]]);
	const old = (before.animations?.[path] as { keys: { id: string }[] }).keys;
	expect([frames[0].id, frames[2].id]).toEqual(old.map(k => k.id));
	const { resolveEffectPasses } = await import("@/effects");
	const passes = resolveEffectPasses({ definition: colorDef.colorEffect, effectParams: adjustmentView.colourParamsAtPlayhead(target()), width: 640, height: 360 });
	expect((passes[0].uniforms.u_params as number[])[0]).toBe(2);
	expect(editor.command.depth()).toBe(depth+1);
	editor.command.undo();
	expect(read()).toEqual(before);
	expect(shownExposure()).toBe(1);
	editor.command.redo();
	expect(read()).toEqual(current);
	expect(shownExposure()).toBe(2);
});
