import { beforeAll, describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { VideoElement } from "@/timeline";

let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let applyOrdinary: typeof import("@/effects/components/apply-effect");
let effectsTab: typeof import("@/effects/components/effects-tab");
let neural: typeof import("@/neural/apply");
let timelineCommands: typeof import("@/commands/timeline");
let sceneBuilder: typeof import("@/services/renderer/scene-builder");
let VideoNode: typeof import("@/services/renderer/nodes/video-node").VideoNode;

const S = 120000;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	applyOrdinary = await import("@/effects/components/apply-effect");
	effectsTab = await import("@/effects/components/effects-tab");
	neural = await import("@/neural/apply");
	timelineCommands = await import("@/commands/timeline");
	sceneBuilder = await import("@/services/renderer/scene-builder");
	({ VideoNode } = await import("@/services/renderer/nodes/video-node"));
	(await import("@/effects/definitions")).registerDefaultEffects();
});

function setup(mediaId = "source") {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "ordered-effects", name: "Ordered effects", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const trackId = editor.scenes.getActiveScene().tracks.main.id;
	const built = elements.buildElementFromMedia({ mediaId, mediaType: "video", name: "Clip", duration: (4 * S) as never, startTime: 0 as never });
	editor.timeline.insertElement({ element: { ...built, sourceDuration: 4 * S } as never, placement: { mode: "explicit", trackId } as never });
	const inserted = editor.scenes.getActiveScene().tracks.main.elements.find((element) => element.name === "Clip");
	if (!inserted) throw new Error("the test clip was not inserted");
	const elementId = inserted.id;
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
	const clip = () => {
		const current = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element;
		if (!current) throw new Error("the test clip disappeared");
		return current as VideoElement;
	};
	return { editor, trackId, elementId, clip };
}

function aiAsset(id: string, effect: string, sourceId?: string): MediaAsset {
	const file = new File([id], `${id}.mov`, { type: "video/quicktime" });
	return {
		id,
		name: file.name,
		url: `blob:${id}`,
		type: "video",
		duration: 4,
		file,
		...(sourceId
			? {
					origin: "result" as const,
					neural: { effect, key: `${id}-key`, label: effect, params: {}, sourceId, originalId: "source", offset: 0 },
				}
			: {}),
	};
}

function renderedVideoIds(editor: import("@/core").EditorCore): string[] {
	const root = sceneBuilder.buildScene({
		tracks: editor.scenes.getActiveScene().tracks,
		mediaAssets: editor.media.getAssets(),
		duration: editor.timeline.getTotalDuration(),
		canvasSize: { width: 1080, height: 1920 },
		background: { type: "color", color: "transparent" },
		isPreview: true,
	});
	const ids: string[] = [];
	const visit = (node: import("@/services/renderer/nodes/base-node").AnyBaseNode) => {
		if (node instanceof VideoNode) ids.push(node.params.mediaId);
		for (const child of node.children) visit(child);
	};
	visit(root);
	return ids;
}

describe("ordered non-destructive effect chain", () => {
	test("updating a standalone FX by its primary ID edits its own parameters, not its secondary effects", () => {
		const { editor } = setup();
		const layer = elements.buildEffectElement({ effectType: "studio.sharpen", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const track = () => editor.scenes.getActiveScene().tracks.overlay[0];
		const read = () => track().elements[0] as import("@/timeline").EffectElement;
		const ref = { trackId: track().id, elementId: read().id };
		const stacked = editor.timeline.addClipEffect({ ...ref, effectType: "studio.sharpen", params: { amount: 0.8 } });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: ref.elementId, paramKey: "radius", time: 0 as never, value: 1 });
		const before = read();
		editor.timeline.updateClipEffectParams({ ...ref, effectId: ref.elementId, params: { amount: 0.2, radius: undefined } });
		expect(read().params).toEqual({ ...before.params, amount: 0.2 });
		expect(read().effects).toEqual(before.effects);
		expect(read().effects![0].id).toBe(stacked);
		expect(read().animations).toEqual(before.animations);
		editor.command.undo();
		expect(read()).toEqual(before);
		editor.command.redo();
		expect(read().params.amount).toBe(0.2);
		expect(read().effects![0].params.amount).toBe(0.8);
	});

	test("a selected adjustment layer keeps its ordered stack, keyframes and grade nodes through removal and undo", async () => {
		const { editor, clip } = setup();
		const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const readTrack = () => editor.scenes.getActiveScene().tracks.overlay.find((track) => track.type === "effect")!;
		const read = () => readTrack().elements[0] as import("@/timeline").EffectElement;
		const ref = { trackId: readTrack().id, elementId: read().id };
		editor.selection.setSelectedElements({ elements: [ref] });
		for (const effectType of ["studio.grain", "studio.grade", "studio.sharpen", "studio.grain"]) {
			expect(applyOrdinary.applyEffectToSelection({ effectType })).toBe(1);
		}
		const [grain, grade, sharp, duplicate] = read().effects!;
		expect(grain.id).not.toBe(duplicate.id);
		const { laneLabel, addableLanes } = await import("@/timeline/keyframes/labels");
		const path = `effects.${duplicate.id}.params.amount` as const;
		expect(laneLabel(read(), path)).toBe("Amount");
		expect(addableLanes(read(), new Set()).some((group) => group.items.some((item) => item.path === path))).toBe(true);
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: duplicate.id, paramKey: "amount", time: 0 as never, value: 0.4 });
		const keys = read().animations;
		expect(keys?.[path]).toBeDefined();
		editor.timeline.removeClipEffect({ ...ref, effectId: sharp.id });
		expect(read().effects?.map(e => e.id)).toEqual([grain.id, grade.id, duplicate.id]);
		expect(read().animations).toEqual(keys);
		expect(clip().effects ?? []).toEqual([]);

		const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
		const { buildScene } = sceneBuilder;
		for (const isPreview of [true, false]) {
			const scene = buildScene({ tracks: editor.scenes.getActiveScene().tracks, mediaAssets: [], duration: editor.timeline.getTotalDuration(),
				canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" }, isPreview });
			const nodes = scene.children.filter(node => node instanceof EffectLayerNode);
			expect(nodes.map(node => node.params.effectType)).toEqual(["studio.color", "studio.grain", "studio.grade", "studio.grain"]);
			expect(nodes.at(-1)?.params.animation?.effectId).toBe(duplicate.id);
		}
		editor.command.undo();
		expect(read().effects?.map(e => e.id)).toEqual([grain.id, grade.id, sharp.id, duplicate.id]);
		expect(read().animations).toEqual(keys);
	});
	test("removing a layer's primary effect preserves its later effects and keyframes in the renderer and history", async () => {
		const { editor } = setup();
		const layer = elements.buildEffectElement({ effectType: "studio.sharpen", startTime: S as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const track = () => editor.scenes.getActiveScene().tracks.overlay.find((row) => row.type === "effect")!;
		const read = () => track().elements[0] as import("@/timeline").EffectElement;
		const ref = { trackId: track().id, elementId: read().id };
		const laterId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grain" });
		const laterPath = `effects.${laterId}.params.amount` as const;
		const primaryPath = `effects.${ref.elementId}.params.amount` as const;
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: laterId, paramKey: "amount", time: 0 as never, value: 0.4 });
		const laterKey = read().animations![laterPath];
		const missing = { id: "missing", type: "previous-pack.unavailable", params: {}, enabled: true };
		editor.timeline.updateElements({ updates: [{ ...ref, patch: {
			effects: [missing, ...read().effects!],
			animations: { ...read().animations, [primaryPath]: laterKey },
		} }] });
		const before = read();
		const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.StandaloneEffectTab, { ...ref, element: before })));
		expect(html).toContain('aria-label="Remove Sharpen"');
		const depth = editor.command.depth();

		editor.timeline.removeClipEffect({ ...ref, effectId: ref.elementId });
		expect(read()).toMatchObject({ id: ref.elementId, startTime: before.startTime, duration: before.duration, effectType: null, params: {} });
		expect(read().effects).toEqual(before.effects);
		expect(read().animations).toEqual({ [laterPath]: laterKey });
		expect(editor.command.depth()).toBe(depth + 1);

		const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
		const { CanvasRenderer } = await import("@/services/renderer/canvas-renderer");
		const { resolveRenderTree } = await import("@/services/renderer/resolve");
		const renderer = new CanvasRenderer({ width: 640, height: 360, fps: { numerator: 30, denominator: 1 } });
		for (const isPreview of [true, false]) {
			const scene = sceneBuilder.buildScene({ tracks: editor.scenes.getActiveScene().tracks, mediaAssets: [],
				duration: editor.timeline.getTotalDuration(), canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000000" }, isPreview });
			await resolveRenderTree({ node: scene, renderer, time: before.startTime });
			const nodes = scene.children.filter((node) => node instanceof EffectLayerNode);
			expect(nodes.map((node) => node.params.effectType)).toEqual([missing.type, "studio.grain"]);
			expect(nodes.filter((node) => node.resolved).map((node) => node.params.effectType)).toEqual(["studio.grain"]);
			expect(nodes.at(-1)?.params.animation?.effectId).toBe(laterId);
		}

		editor.command.undo();
		expect(read()).toEqual(before);
		editor.command.redo();
		expect(read().effectType).toBeNull();
		editor.timeline.removeClipEffect({ ...ref, effectId: missing.id });
		editor.timeline.removeClipEffect({ ...ref, effectId: laterId });
		expect(editor.timeline.getElementsWithTracks({ elements: [ref] })).toEqual([]);
		editor.command.undo();
		expect(read().animations).toEqual({ [laterPath]: laterKey });
	});

	test("removing a filter, adjustment or duplicate Chroma Key preserves the other rows and their keys", () => {
		const { editor, trackId, elementId, clip } = setup();
		const ref = { trackId, elementId };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { exposure: 0.3, look: "custom", lutName: "LUT", lutData: "data", vignette: 15 } });
		const firstKeyId = editor.timeline.addClipEffect({ ...ref, effectType: "kadr.effect.chromaKey", params: { tolerance: 20 } });
		const secondKeyId = editor.timeline.addClipEffect({ ...ref, effectType: "kadr.effect.chromaKey", params: { tolerance: 45 } });
		const gradeId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grade" });
		const lastId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grain" });
		for (const [effectId, paramKey] of [[colorId, "lookIntensity"], [colorId, "vignette"], [firstKeyId, "tolerance"], [secondKeyId, "tolerance"], [lastId, "amount"]]) {
			editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: 0 as never, value: 10 });
		}
		const before = clip();
		expect(Object.keys(before.animations!)).toHaveLength(5);
		const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.ClipEffectsTab, { element: before, trackId })));
		expect([...html.matchAll(/data-clip-effect-kind="([^"]+)"/g)].map((match) => match[1])).toEqual(["adjustment", "filter", "effect", "effect", "effect", "effect"]);
		expect(html.match(/data-remove-effect=/g)).toHaveLength(6);

		editor.timeline.removeClipEffect({ ...ref, effectId: colorId, scope: "adjustment" });
		expect(clip().effects?.[0].params).toMatchObject({ look: "custom", lutData: "data", exposure: 0, vignette: 0 });
		expect(clip().animations?.[`effects.${colorId}.params.lookIntensity`]).toBeDefined();
		expect(clip().animations?.[`effects.${colorId}.params.vignette`]).toBeUndefined();
		editor.command.undo();
		expect(clip()).toEqual(before);

		editor.timeline.removeClipEffect({ ...ref, effectId: colorId, scope: "filter" });
		editor.timeline.removeClipEffect({ ...ref, effectId: firstKeyId });
		expect(clip().effects?.map((effect) => effect.id)).toEqual([colorId, secondKeyId, gradeId, lastId]);
		expect(clip().effects?.[0].params).toMatchObject({ look: "none", exposure: 0.3, vignette: 15 });
		expect(clip().effects?.[0].params).not.toHaveProperty("lutData");
		expect(Object.keys(clip().animations!)).toEqual([
			`effects.${colorId}.params.vignette`, `effects.${secondKeyId}.params.tolerance`, `effects.${lastId}.params.amount`,
		]);
		editor.command.undo();
		editor.command.undo();
		expect(clip()).toEqual(before);
	});

	test("filter and correction bypass separately without clearing values, keyframes or a following effect", async () => {
		const { editor, trackId, elementId, clip } = setup();
		const ref = { trackId, elementId };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { look: "clean", exposure: 0.4, lookIntensity: 81, vignette: 20 } });
		const laterId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grain" });
		for (const [effectId, paramKey, value] of [[colorId, "exposure", 0.7], [colorId, "lookIntensity", 62], [laterId, "amount", 0.3]] as const) {
			editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: 0 as never, value });
		}
		const { resolveEffectPasses, effectsRegistry } = await import("@/effects");
		const original = clip();
		const passes = () => resolveEffectPasses({ definition: effectsRegistry.get("studio.color"), effectParams: clip().effects![0].params, width: 640, height: 360 });
		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId, scope: "filter" });
		expect(passes().map((pass) => pass.shader)).toEqual(["studio.color", "studio.color.look"]);
		expect(passes()[1].textures).toBeUndefined();
		expect((passes()[1].uniforms.u_params as number[])[0]).toBe(0.2);
		expect(clip().effects?.[0].params).toEqual({ ...original.effects![0].params, filterEnabled: false });
		expect(clip().animations).toEqual(original.animations);
		expect(clip().effects?.[1]).toEqual(original.effects?.[1]);
		let html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.ClipEffectsTab, { element: clip(), trackId })));
		expect(html).toContain('aria-label="Toggle Filter · Clean" aria-pressed="false"');
		expect(html).toContain('aria-label="Toggle Color adjustment" aria-pressed="true"');

		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId, scope: "adjustment" });
		expect(passes()).toEqual([]);
		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId, scope: "filter" });
		expect(passes().map((pass) => pass.shader)).toEqual(["studio.color.look"]);
		expect(passes()[0]).toMatchObject({ textures: ["lut:look:clean"], uniforms: { u_params: [0, 0.81, 33, 1] } });
		expect(clip().animations).toEqual(original.animations);
		editor.command.undo();
		editor.command.undo();
		editor.command.undo();
		expect(clip()).toEqual(original);

		// A saved aggregate bypass from before the split keeps the other part off when either row is switched on.
		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId });
		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId, scope: "filter" });
		expect(clip().effects?.[0]).toMatchObject({ enabled: true, params: { adjustmentEnabled: false, filterEnabled: true } });
		expect(passes().map((pass) => pass.shader)).toEqual(["studio.color.look"]);
		html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.ClipEffectsTab, { element: clip(), trackId })));
		expect(html).toContain('aria-label="Toggle Color adjustment" aria-pressed="false"');
	});

	test("bypassing a standalone primary leaves its later effect active with its original timing and animation", async () => {
		const { editor } = setup();
		const layer = elements.buildEffectElement({ effectType: "studio.sharpen", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const track = () => editor.scenes.getActiveScene().tracks.overlay.find((row) => row.type === "effect")!;
		const read = () => track().elements[0] as import("@/timeline").EffectElement;
		const ref = { trackId: track().id, elementId: read().id };
		const laterId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grain" });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: laterId, paramKey: "amount", time: 0 as never, value: 0.35 });
		const original = read();
		editor.timeline.toggleClipEffect({ ...ref, effectId: ref.elementId });
		expect(read()).toEqual({ ...original, primaryEffectEnabled: false });
		const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.StandaloneEffectTab, { trackId: ref.trackId, element: read() })));
		expect(html).toContain('aria-label="Toggle Sharpen" aria-pressed="false"');
		const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
		for (const isPreview of [true, false]) {
			const scene = sceneBuilder.buildScene({ tracks: editor.scenes.getActiveScene().tracks, mediaAssets: [],
				duration: editor.timeline.getTotalDuration(), canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000000" }, isPreview });
			const nodes = scene.children.filter((node) => node instanceof EffectLayerNode);
			expect(nodes.map((node) => node.params.effectType)).toEqual(["studio.grain"]);
			expect(nodes[0].params.animation?.effectId).toBe(laterId);
		}
		editor.command.undo();
		expect(read()).toEqual(original);
		editor.command.redo();
		expect(read()).toEqual({ ...original, primaryEffectEnabled: false });
	});

	test("ordinary effects: removing the first by id preserves the second, source and undo/redo", () => {
		const { editor, trackId, elementId, clip } = setup();
		editor.media.setAssets({ assets: [aiAsset("source", "source")] });
		expect(applyOrdinary.applyEffectToSelection({ effectType: "pro.fx.bloom" })).toBe(1);
		expect(applyOrdinary.applyEffectToSelection({ effectType: "pro.fx.camcorder90s" })).toBe(1);
		expect(clip().effects?.map((effect) => effect.type)).toEqual(["pro.fx.bloom", "pro.fx.camcorder90s"]);
		expect(renderedVideoIds(editor)).toEqual(["source"]);
		expect(editor.media.getAssets().map((asset) => asset.id)).toEqual(["source"]);
		const first = clip().effects?.[0];
		if (!first) throw new Error("the first effect was not applied");

		editor.timeline.removeClipEffect({ trackId, elementId, effectId: first.id });
		expect(clip().effects?.map((effect) => effect.type)).toEqual(["pro.fx.camcorder90s"]);
		expect(clip().mediaId).toBe("source");
		expect(renderedVideoIds(editor)).toEqual(["source"]);
		editor.command.undo();
		expect(clip().effects?.map((effect) => effect.type)).toEqual(["pro.fx.bloom", "pro.fx.camcorder90s"]);
		editor.command.redo();
		expect(clip().effects?.map((effect) => effect.type)).toEqual(["pro.fx.camcorder90s"]);
	});

	test("AI color then Remove background and Deflicker: removing color rebuilds downstream once with undo/redo", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = aiAsset("source", "source");
		const colour = aiAsset("colour", "ai.autoColor", "source");
		const cutout = aiAsset("cutout", "ai.removeBackground", "colour");
		const exportCutout = aiAsset("cutout-export", "ai.removeBackground", "colour");
		const deflicker = aiAsset("deflicker", "ai.deflicker", "cutout");
		exportCutout.neural = { ...exportCutout.neural!, quality: "accurate" };
		cutout.neural = { ...cutout.neural!, exportId: exportCutout.id };
		editor.media.setAssets({ assets: [source, colour, cutout, exportCutout, deflicker] });
		expect(neural.aiStepsOf(editor.media.getAssets(), clip()).map((step) => step.neural?.effect)).toEqual(["ai.autoColor", "ai.removeBackground", "ai.deflicker"]);
		expect(renderedVideoIds(editor)).toEqual(["deflicker"]);
		const depth = editor.command.depth();
		const recomputed: string[] = [];

		expect(
			await neural.removeAiStep(trackId, elementId, colour.id, async ({ editor: currentEditor, asset, step }) => {
				const info = step.neural;
				if (!info) return null;
				recomputed.push(`${info.effect}<-${asset.id}`);
				const result = aiAsset(`rebuilt-${step.id}`, info.effect, asset.id);
				result.neural = { ...info, key: `rebuilt-${info.key}`, sourceId: asset.id, originalId: "source", exportId: undefined };
				const additions = [result];
				if (info.exportId) {
					const exported = aiAsset(`rebuilt-${step.id}-export`, info.effect, asset.id);
					exported.neural = { ...info, key: `rebuilt-${info.key}-export`, sourceId: asset.id, originalId: "source", quality: "accurate", exportId: undefined };
					result.neural = { ...result.neural, exportId: exported.id };
					additions.push(exported);
				}
				currentEditor.media.setAssets({ assets: [...currentEditor.media.getAssets(), ...additions] });
				return {
					result,
					patch: { mediaId: result.id, aiOff: undefined },
				};
			}),
		).toBe(true);

		const assets = editor.media.getAssets();
		expect(assets.find((asset) => asset.id === "source")).toBe(source);
		expect(recomputed).toEqual(["ai.removeBackground<-source", "ai.deflicker<-rebuilt-cutout"]);
		const remaining = neural.aiStepsOf(assets, clip());
		expect(remaining.map((step) => step.neural?.effect)).toEqual(["ai.removeBackground", "ai.deflicker"]);
		expect(remaining[0]?.neural?.sourceId).toBe("source");
		expect(remaining[1]?.neural?.sourceId).toBe(remaining[0]?.id);
		expect(clip().mediaId).toBe("rebuilt-deflicker");
		expect(renderedVideoIds(editor)).toEqual(["rebuilt-deflicker"]);
		const exported = assets.find((asset) => asset.id === remaining[0]?.neural?.exportId);
		expect(exported?.neural?.sourceId).toBe("source");
		expect(exported?.neural?.quality).toBe("accurate");
		expect(editor.command.depth()).toBe(depth + 1);

		editor.command.undo();
		expect(neural.aiStepsOf(editor.media.getAssets(), clip()).map((step) => step.neural?.effect)).toEqual(["ai.autoColor", "ai.removeBackground", "ai.deflicker"]);
		expect(clip().mediaId).toBe("deflicker");
		editor.command.redo();
		expect(neural.aiStepsOf(editor.media.getAssets(), clip()).map((step) => step.neural?.effect)).toEqual(["ai.removeBackground", "ai.deflicker"]);
		expect(clip().mediaId).toBe("rebuilt-deflicker");
	});


	test("editing a clip while its AI chain rebuilds keeps the live edit and restores only the chain on undo", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = aiAsset("source", "source");
		const cutout = aiAsset("cutout", "ai.removeBackground", "source");
		const deflicker = aiAsset("deflicker", "ai.deflicker", "cutout");
		const rebuilt = aiAsset("rebuilt-deflicker", "ai.deflicker", source.id);
		editor.media.setAssets({ assets: [source, cutout, deflicker, rebuilt] });

		const pending = Promise.withResolvers<void>();
		const removing = neural.removeAiStep(trackId, elementId, cutout.id, async ({ asset }) => {
			expect(asset.id).toBe(source.id);
			await pending.promise;
			return { result: rebuilt, patch: { mediaId: rebuilt.id } };
		});
		expect(clip().mediaId).toBe(deflicker.id);
		editor.command.execute({ command: new timelineCommands.UpdateElementsCommand({ updates: [{ trackId, elementId, patch: { name: "Edited while rebuilding" } }] }) });
		pending.resolve();
		expect(await removing).toBe(true);
		expect(clip()).toMatchObject({ name: "Edited while rebuilding", mediaId: rebuilt.id });
		editor.command.undo();
		expect(clip()).toMatchObject({ name: "Edited while rebuilding", mediaId: deflicker.id });
	});

	test("switching projects during a chain rebuild leaves the opened project untouched", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = aiAsset("source", "source");
		const cutout = aiAsset("cutout", "ai.removeBackground", "source");
		const deflicker = aiAsset("deflicker", "ai.deflicker", "cutout");
		const rebuilt = aiAsset("rebuilt-deflicker", "ai.deflicker", source.id);
		editor.media.setAssets({ assets: [source, cutout, deflicker, rebuilt] });

		const pending = Promise.withResolvers<void>();
		const removing = neural.removeAiStep(trackId, elementId, cutout.id, async () => {
			await pending.promise;
			return { result: rebuilt, patch: { mediaId: rebuilt.id } };
		});
		const original = editor.project.getActive();
		if (!original) throw new Error("The test project should be open");
		editor.project.setActiveProject({ project: { ...original, metadata: { ...original.metadata, id: "duplicate-project" } } });
		editor.command.clear();
		editor.command.execute({ command: new timelineCommands.UpdateElementsCommand({ updates: [{ trackId, elementId, patch: { name: "Different project's clip" } }] }) });
		pending.resolve();
		expect(await removing).toBe(false);
		expect(clip()).toMatchObject({ name: "Different project's clip", mediaId: deflicker.id });
	});

	test("reapplying an earlier effect replaces it and rebuilds the next one in place", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = aiAsset("source", "source");
		const cutout = aiAsset("cutout", "ai.blurBackground", "source");
		const deflicker = aiAsset("deflicker", "ai.deflicker", cutout.id);
		const newCutout = aiAsset("stronger-cutout", "ai.blurBackground", source.id);
		const newDeflicker = aiAsset("new-deflicker", "ai.deflicker", newCutout.id);
		const { FAMILIES, helperOptions } = await import("@/neural/catalog");
		const cachedKey = async (input: MediaAsset, family: "background" | "deflicker", values: Record<string, string | number>) => {
			const spec = FAMILIES[family];
			const bits = ["neuralfx-1", input.id, input.file.size, spec.op, JSON.stringify(Object.entries(helperOptions(spec, values)).sort()), "0.000", "4.000", family === "background" ? "balanced" : ""];
			return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bits.join("|")))).toString("hex").slice(0, 40);
		};
		const values = { mode: "blur", blur: 90 };
		newCutout.neural = { ...newCutout.neural!, params: values, key: await cachedKey(source, "background", values), exportId: "accurate-cutout" };
		newDeflicker.neural = { ...newDeflicker.neural!, key: await cachedKey(newCutout, "deflicker", {}) };
		editor.media.setAssets({ assets: [source, cutout, deflicker, newCutout, newDeflicker, aiAsset("accurate-cutout", "ai.blurBackground", source.id)] });
		const depth = editor.command.depth();

		expect(neural.applyToClip(trackId, elementId, "background", values)).toBe(true);
		for (let attempts = 0; clip().mediaId === deflicker.id && attempts < 20; attempts++) await Bun.sleep(2);

		expect(neural.aiStepsOf(editor.media.getAssets(), clip()).map((step) => step.id)).toEqual([newCutout.id, newDeflicker.id]);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(neural.aiStepsOf(editor.media.getAssets(), clip()).map((step) => step.id)).toEqual([cutout.id, deflicker.id]);
	});

	test("disabling the first effect keeps the second and undo restores just that toggle", () => {
		const { editor, trackId, elementId, clip } = setup();
		editor.media.setAssets({ assets: [aiAsset("source", "source")] });
		expect(applyOrdinary.applyEffectToSelection({ effectType: "pro.fx.bloom" })).toBe(1);
		expect(applyOrdinary.applyEffectToSelection({ effectType: "pro.fx.camcorder90s" })).toBe(1);
		const [first, second] = clip().effects ?? [];
		if (!first || !second) throw new Error("the two effects were not applied");
		const depth = editor.command.depth();
		editor.timeline.toggleClipEffect({ trackId, elementId, effectId: first.id });
		// the chain stays in order, and only the first one is off — the source is still the clip's own media
		expect(clip().effects?.map((effect) => [effect.type, effect.enabled !== false])).toEqual([
			["pro.fx.bloom", false],
			["pro.fx.camcorder90s", true],
		]);
		expect(clip().mediaId).toBe("source");
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(clip().effects?.map((effect) => [effect.type, effect.enabled !== false])).toEqual([
			["pro.fx.bloom", true],
			["pro.fx.camcorder90s", true],
		]);
	});

	test("reordering the chain keeps both effects and undo puts the order back", () => {
		const { editor, trackId, elementId, clip } = setup();
		editor.media.setAssets({ assets: [aiAsset("source", "source")] });
		applyOrdinary.applyEffectToSelection({ effectType: "pro.fx.bloom" });
		applyOrdinary.applyEffectToSelection({ effectType: "pro.fx.camcorder90s" });
		const depth = editor.command.depth();
		editor.timeline.reorderClipEffects?.({ trackId, elementId, fromIndex: 0, toIndex: 1 });
		expect(clip().effects?.map((effect) => effect.type)).toEqual(["pro.fx.camcorder90s", "pro.fx.bloom"]);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(clip().effects?.map((effect) => effect.type)).toEqual(["pro.fx.bloom", "pro.fx.camcorder90s"]);
	});

	test("turning off project color correction preserves the earlier cutout and clip effects", async () => {
		const { editor, trackId, elementId, clip } = setup("colour");
		const cutout = aiAsset("cutout", "ai.removeBackground", "source");
		editor.media.setAssets({ assets: [aiAsset("source", "source"), cutout, aiAsset("colour", "ai.autoColor", cutout.id)] });
		const grain = editor.timeline.addClipEffect({ trackId, elementId, effectType: "studio.grain" });
		const { setProjectEdit } = await import("@/components/editor/panels/properties/project-tab");
		await setProjectEdit("colorsBetter", false);
		expect(clip().mediaId).toBe(cutout.id);
		expect(clip().effects?.map((effect) => effect.id)).toEqual([grain]);
		editor.command.undo();
		expect(clip().mediaId).toBe("colour");
	});

	test("an enabled inspector shadow or animation appears beside effects and removes independently", async () => {
		const { editor, trackId, elementId, clip } = setup();
		const { clipSettingEffects, removeClipSettingEffect } = await import("../clip-setting-effects");
		const grain = editor.timeline.addClipEffect({ trackId, elementId, effectType: "studio.grain" });
		editor.timeline.updateElements({ updates: [{ trackId, elementId, patch: { params: {
			...clip().params, "shadow.enabled": true, "shadow.distance": 28, "anim.in": "pop", "anim.out": "fade",
		} } }] });
		expect(clipSettingEffects(clip()).map((row) => row.id)).toEqual(["shadow", "anim.in", "anim.out"]);
		removeClipSettingEffect(editor, trackId, elementId, "shadow");
		expect(clip().params["shadow.enabled"]).toBe(false);
		expect(clip().params["shadow.distance"]).not.toBe(28);
		removeClipSettingEffect(editor, trackId, elementId, "anim.in");
		expect(clipSettingEffects(clip()).map((row) => row.id)).toEqual(["anim.out"]);
		expect(clip().effects?.[0].id).toBe(grain);
		expect(clip().mediaId).toBe("source");
		editor.command.undo();
		editor.command.undo();
		expect(clip().params["shadow.distance"]).toBe(28);
	});
	test("every AI row in the applied Effects list has a remove control alongside its settings shortcut", () => {
		const { editor, trackId, clip } = setup("deflicker");
		editor.media.setAssets({
			assets: [
				aiAsset("source", "source"),
				aiAsset("colour", "ai.autoColor", "source"),
				aiAsset("cutout", "ai.removeBackground", "colour"),
				aiAsset("deflicker", "ai.deflicker", "cutout"),
			],
		});

		const html = renderToStaticMarkup(
			React.createElement(
				TooltipProvider,
				null,
				React.createElement(effectsTab.ClipEffectsTab, { element: clip(), trackId }),
			),
		);
		const removals = [...html.matchAll(/aria-label="Remove ([^"]+)"/g)].map((match) => match[1]);
		expect(removals).toEqual(["ai.autoColor", "ai.removeBackground", "ai.deflicker"]);
		expect(html).toContain('aria-label="Toggle ai.deflicker"');
		expect([...html.matchAll(/data-ai-step-open="([^"]+)"/g)].map((match) => match[1])).toEqual(["adjust.autoColor", "cutout.remove", "video.deflicker"]);
	});

	test("Inspector keeps nonadjacent effects of the same type in execution order", () => {
		const { editor, trackId, elementId, clip } = setup();
		for (const effectType of ["studio.shake", "studio.zoomBlur", "studio.handheld"]) {
			expect(applyOrdinary.applyEffectToSelection({ effectType })).toBe(1);
		}
		editor.timeline.reorderClipEffects({ trackId, elementId, fromIndex: -1, toIndex: 1 });
		const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.ClipEffectsTab, { element: clip(), trackId })));
		expect([...html.matchAll(/data-clip-effect="([^"]+)"/g)].map((item) => item[1])).toEqual(["studio.shake", "studio.zoomBlur", "studio.handheld"]);
		expect([...html.matchAll(/data-effect-section="([^"]+)"/g)].map((item) => item[1])).toEqual(["Live effects", "Camera", "Blur", "Camera"]);
	});

	test("removing a legacy stabilization rebases later effects, trims and trackers in one undo step", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = { ...aiAsset("source", "source"), duration: 30 };
		const legacy = { ...aiAsset("legacy", "source"), duration: 10, motionProxy: { of: source.id, a: 10, b: 20, m: 1, fps: 30, v: 0 } };
		const top = { ...aiAsset("deflicker", "ai.deflicker", legacy.id), duration: 8 };
		top.neural = { ...top.neural!, offset: 2 };
		const rebuilt = { ...aiAsset("rebuilt-deflicker", "ai.deflicker", source.id), duration: 30 };
		editor.media.setAssets({ assets: [source, legacy, top, rebuilt] });
		editor.timeline.updateElements({ updates: [{ trackId, elementId, patch: {
			trimStart: S as never, trimEnd: 3 * S as never, sourceDuration: 8 * S as never,
			trackers: [{ id: "tracker", name: "Face 1", kind: "face", frame: [100, 100], smoothing: 0, samples: [[2, 0.5, 0.5, 0.2, 0.2]] }],
			params: { "stabilize.level": "most", "stabilize.of": source.id, "stabilize.a": 10, "stabilize.src": 30 * S },
		} }] });
		const original = clip();
		expect(neural.aiStepsOf(editor.media.getAssets(), original).map((asset) => asset.id)).toEqual([legacy.id, top.id]);
		const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.ClipEffectsTab, { element: original, trackId })));
		expect(html).toContain('aria-label="Remove Stabilize"');
		expect(html).toContain('aria-label="Remove Face 1"');
		const depth = editor.command.depth();
		expect(await neural.removeAiStep(trackId, elementId, legacy.id, async ({ asset, element, step }) => {
			expect(asset).toBe(source);
			expect(step.id).toBe(top.id);
			expect(Number(element.trimStart)).toBe(13 * S);
			return { result: rebuilt, patch: neural.mediaPatch(element, rebuilt, 0, undefined) };
		})).toBe(true);
		expect(clip()).toMatchObject({ mediaId: rebuilt.id, trimStart: 13 * S, trimEnd: 13 * S, sourceDuration: 30 * S });
		expect(clip().trackers?.[0]?.samples[0]?.[0]).toBe(14);
		expect(neural.aiStepsOf(editor.media.getAssets(), clip()).map((asset) => asset.id)).toEqual([rebuilt.id]);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(clip()).toEqual(original);
		editor.command.redo();
		expect(clip().mediaId).toBe(rebuilt.id);
		expect(editor.media.getAssets().find((asset) => asset.id === source.id)?.file).toBe(source.file);
	});

	test("removing Reverse under a later effect accounts for the flipped source range and tracker samples", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = { ...aiAsset("source", "source"), duration: 20 };
		const reverse = { ...aiAsset("reverse", "source"), duration: 10, motionProxy: { of: source.id, a: 5, b: 15, m: 1, fps: 30, reverse: true } };
		const top = { ...aiAsset("deflicker", "ai.deflicker", reverse.id), duration: 10 };
		const rebuilt = { ...aiAsset("rebuilt-deflicker", "ai.deflicker", source.id), duration: 20 };
		editor.media.setAssets({ assets: [source, reverse, top, rebuilt] });
		editor.timeline.updateElements({ updates: [{ trackId, elementId, patch: {
			trimStart: 2 * S as never, trimEnd: 4 * S as never, sourceDuration: 10 * S as never,
			reversed: { mediaId: source.id, a: 5, b: 15, sourceDuration: 20 * S },
			trackers: [{ id: "tracker", name: "Face 1", kind: "face", frame: [100, 100], smoothing: 0, samples: [[2, 0.2], [5, 0.5]] }],
		} }] });
		expect(await neural.removeAiStep(trackId, elementId, reverse.id, async ({ asset, element }) => {
			expect(asset).toBe(source);
			expect(Number(element.trimStart)).toBe(9 * S);
			return { result: rebuilt, patch: neural.mediaPatch(element, rebuilt, 0, undefined) };
		})).toBe(true);
		expect(clip().mediaId).toBe(rebuilt.id);
		expect(clip().reversed).toBeUndefined();
		expect(clip().trackers?.[0]?.samples).toEqual([[10, 0.5], [13, 0.2]]);
		editor.command.undo();
		expect(clip().reversed?.mediaId).toBe(source.id);
		expect(clip().trackers?.[0]?.samples).toEqual([[2, 0.2], [5, 0.5]]);
	});

	test("earlier baked effects offer removal and only the terminal result offers reversible bypass", async () => {
		const { editor, trackId, elementId, clip } = setup("deflicker");
		const source = aiAsset("source", "source");
		const stable = { ...aiAsset("stable", "source"), motionProxy: { of: source.id, a: 0, b: 4, m: 1, fps: 30, v: 0 } };
		const cutout = aiAsset("cutout", "ai.removeBackground", stable.id);
		const deflicker = aiAsset("deflicker", "ai.deflicker", cutout.id);
		editor.media.setAssets({ assets: [source, stable, cutout, deflicker] });
		editor.timeline.updateElements({ updates: [{ trackId, elementId, patch: { params: { "stabilize.level": "recommended", "stabilize.of": source.id } } }] });
		const { AiStepSwitch } = await import("@/neural/components/ai-step-switch");
		const { StabilizeSection } = await import("@/components/editor/panels/properties/sections/stabilize");
		const render = (body: React.ReactElement) => renderToStaticMarkup(React.createElement(TooltipProvider, null, body));
		const early = render(React.createElement(AiStepSwitch, { element: clip(), trackId, families: ["background"] }));
		const stabilization = render(React.createElement(StabilizeSection, { element: clip(), trackId }));
		expect(early).toContain('title="Remove and recalculate later effects"');
		expect(early).not.toContain('role="switch"');
		expect(stabilization).toContain('title="Remove and recalculate later effects"');
		expect(stabilization).not.toContain('role="switch"');

		const terminal = () => render(React.createElement(AiStepSwitch, { element: clip(), trackId, families: ["deflicker"] }));
		expect(terminal()).toContain('aria-checked="true"');
		expect(terminal()).toContain('title="Remove this effect"');
		expect(neural.toggleAiResult(trackId, elementId)).toBe(true);
		expect(terminal()).toContain('aria-checked="false"');
		expect(clip().mediaId).toBe(cutout.id);
		expect(clip().aiOff).toBe(deflicker.id);
		expect(neural.toggleAiResult(trackId, elementId)).toBe(true);
		expect(clip().mediaId).toBe(deflicker.id);
	});

	test("the terminal Reverse switch bypasses and restores the same rendered copy", async () => {
		const { editor, trackId, elementId, clip } = setup("reverse");
		const source = aiAsset("source", "source");
		const reverse = { ...aiAsset("reverse", "source"), motionProxy: { of: source.id, a: 0, b: 4, m: 1, fps: 30, reverse: true } };
		editor.media.setAssets({ assets: [source, reverse] });
		editor.timeline.updateElements({ updates: [{ trackId, elementId, patch: { reversed: { mediaId: source.id, a: 0, b: 4 } } }] });
		const { toggleReverse } = await import("@/motion/client");
		expect(await toggleReverse(elementId)).toBe(true);
		expect(clip()).toMatchObject({ mediaId: source.id, aiOff: reverse.id, reversed: undefined });
		expect(await toggleReverse(elementId)).toBe(true);
		expect(clip()).toMatchObject({ mediaId: reverse.id, aiOff: undefined, reversed: { mediaId: source.id } });
		expect(editor.media.getAssets()).toEqual([source, reverse]);
	});
});

test.each(["clip", "layer"] as const)("saved sparse %s effect keeps newly authored keys in both preview and strict render", async (kind) => {
	const { editor, trackId, elementId, clip } = setup();
	const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { colourParamsAtPlayhead, resolveElementColorTarget } = await import("@/effects/components/adjustment-view");
	const { storageService } = await import("@/services/storage/service");
	let ref = { trackId, elementId };
	let effectId: string;
	if (kind === "layer") {
		const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: { ...layer, params: { look: "none" } }, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const row = editor.scenes.getActiveScene().tracks.overlay[0];
		ref = { trackId: row.id, elementId: row.elements[0].id };
		effectId = ref.elementId;
	} else {
		effectId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color" })!;
		// Older project data can omit a setting that the current effect definition supplies.
		editor.timeline.updateElements({ updates: [{ ...ref, patch: {
			effects: clip().effects!.map(effect => effect.id === effectId ? { ...effect, params: { look: "none" } } : effect),
		} }] });
	}
	const read = () => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
	const actualParams = () => {
		const element = read();
		return element.type === "effect" ? element.params : (element as VideoElement).effects!.find(effect => effect.id === effectId)!.params;
	};
	expect(actualParams()).toEqual({ look: "none" });
	const path = `effects.${effectId}.params.exposure` as const;
	editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey: "exposure", time: 0 as never, value: 0.5 });
	editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey: "exposure", time: (2 * S) as never, value: 1.5 });
	expect(read().animations![path]).toBeDefined();
	expect(actualParams()).toEqual({ look: "none" }); // authoring a key never rewrites legacy base params
	editor.playback.seek({ time: S as never });
	expect(colourParamsAtPlayhead(resolveElementColorTarget(ref.trackId, read())!).exposure).toBe(1);
	const { resolveEffectParamsAtTime, buildEffectParamPath } = await import("@/animation");
	const { colorEffect } = await import("@/effects/definitions/studio/color");
	const params = actualParams();
	const orphanPath = buildEffectParamPath({ effectId, paramKey: "previousPackRetiredSetting" });
	const wrongEffectPath = buildEffectParamPath({ effectId: "other-effect", paramKey: "exposure" });
	const withOrphan = { ...read().animations, [orphanPath]: read().animations![path], [wrongEffectPath]: read().animations![path] };
	expect(resolveEffectParamsAtTime({ effectId, params, animations: withOrphan, localTime: S, paramDefinitions: colorEffect.params })).toEqual({ look: "none", exposure: 1 });
	expect(params).toEqual({ look: "none" }); // no mutation or invented base setting

	const canvas = { width: 320, height: 180 } as unknown as OffscreenCanvas;
	const renderer = {
		width: 320, height: 180, fps: { numerator: 30, denominator: 1 },
		videoCache: { getFrameAt: async () => ({ canvas, timestamp: 0, duration: 1 / 30 }), shownFrame: () => ({ canvas, timestamp: 0, duration: 1 / 30 }) },
	} as unknown as import("@/services/renderer/canvas-renderer").CanvasRenderer;
	const media: MediaAsset = { ...aiAsset("source", "fixture"), width: 320, height: 180, fps: 30 };
	const now = () => editor.scenes.getActiveScene().tracks;
	const renderValue = async (tracks: import("@/timeline").SceneTracks, tick: number, isPreview: boolean) => {
		const scene = sceneBuilder.buildScene({ tracks, mediaAssets: [media], duration: 4 * S, canvasSize: { width: 320, height: 180 }, background: { type: "color", color: "#000000" }, isPreview });
		const result = await resolveRenderTree({ node: scene, renderer, time: tick, strict: !isPreview });
		expect(result.issues).toEqual([]);
		if (kind === "layer") {
			const node = scene.children.find(node => node instanceof EffectLayerNode && node.params.effectId === effectId) as InstanceType<typeof EffectLayerNode>;
			return (node?.resolved?.passes.find(pass => pass.shader === "studio.color")?.uniforms.u_params as number[] | undefined)?.[0];
		}
		const node = scene.children.find(node => node instanceof VideoNode && node.params.elementId === ref.elementId) as InstanceType<typeof VideoNode>;
		return (node.resolved?.effectPasses.flat().find(pass => pass.shader === "studio.color")?.uniforms.u_params as number[] | undefined)?.[0];
	};
	const checkAt = async (tracks: import("@/timeline").SceneTracks, tick: number, expected: number | undefined) => {
		const values = await Promise.all([renderValue(tracks, tick, true), renderValue(tracks, tick, false)]);
		expect(values).toEqual([expected, expected]);
	};
	const saved = now();
	await checkAt(saved, S, 1);
	await checkAt(saved, 0, 0.5);
	await checkAt(saved, 2 * S, 1.5);
	const stored = storageService.deserializeProject({ serializedProject: JSON.parse(JSON.stringify(storageService.serializeProject({
		project: { ...editor.project.getActive(), scenes: editor.scenes.getScenes() },
	}))) });
	await checkAt(stored.scenes[0].tracks, S, 1);
	editor.command.undo();
	await checkAt(now(), S, 0.5);
	editor.command.redo();
	await checkAt(now(), S, 1);
	editor.timeline.toggleClipEffect({ ...ref, effectId });
	await checkAt(now(), S, undefined);
	editor.command.undo();
	await checkAt(now(), S, 1);
	expect(actualParams()).toEqual({ look: "none" });
});

test("splitting a keyed standalone effect remaps only the new primary owner and preserves rendered animation", async () => {
	const { editor } = setup();
	const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { buildEffectParamPath } = await import("@/animation");
	const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
	editor.timeline.insertElement({ element: { ...layer, duration: (4*S) as never, params: { look: "none", exposure: .25 } }, placement: { mode: "auto", trackType: "effect", newTrack: true } });
	const track = () => editor.scenes.getActiveScene().tracks.overlay.find(t=>t.type==="effect")!;
	const ref = { trackId: track().id, elementId: track().elements[0].id };
	const sibling = editor.timeline.addClipEffect({ ...ref, effectType: "studio.sharpen", params: { amount: .3 } });
	const muted = editor.timeline.addClipEffect({ ...ref, effectType: "studio.grain", params: { amount: .5 } });
	editor.timeline.toggleClipEffect({ ...ref, effectId: muted });
	for (const [effectId, paramKey, first, last] of [[ref.elementId,"exposure",.5,1.5],[sibling,"amount",.2,.8]] as const) {
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: 0 as never, value: first });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: (4*S) as never, value: last });
	}
	const oldPath = buildEffectParamPath({ effectId: ref.elementId, paramKey:"exposure" });
	const siblingPath = buildEffectParamPath({ effectId: sibling, paramKey:"amount" });
	const before = editor.scenes.getActiveScene().tracks;
	const original = track().elements[0];
	const canvas = { width:320,height:180 } as unknown as OffscreenCanvas;
	const renderer = {
		width:320,height:180,fps:{numerator:30,denominator:1},
		videoCache:{getFrameAt:async()=>({canvas,timestamp:0,duration:1/30}),shownFrame:()=>({canvas,timestamp:0,duration:1/30})},
	} as unknown as import("@/services/renderer/canvas-renderer").CanvasRenderer;
	const media: MediaAsset = {...aiAsset("source","fixture"),width:320,height:180,fps:30};
	const render = async (tracks: typeof before,tick:number,isPreview:boolean) => {
		const scene = sceneBuilder.buildScene({tracks,mediaAssets:[media],duration:4*S,canvasSize:{width:320,height:180},background:{type:"color",color:"#000000"},isPreview});
		const result = await resolveRenderTree({node:scene,renderer,time:tick,strict:!isPreview});
		expect(result.issues).toEqual([]);
		return scene.children.filter((node):node is InstanceType<typeof EffectLayerNode>=>node instanceof EffectLayerNode).flatMap(node=>(node.resolved?.passes??[]).map(pass=>({shader:pass.shader,value:(pass.uniforms.u_params as number[]|undefined)?.[0]})));
	};
	const expectMoment = async(tracks:typeof before,t:number,exposure:number,amount:number) => {
		const visual = await render(tracks,t,true);
		expect(visual.map(p=>p.shader)).toEqual(["studio.color","studio.sharpen"]);
		expect(visual[0].value).toBeCloseTo(exposure,5);
		expect(visual[1].value).toBeCloseTo(amount,5);
		expect(await render(tracks,t,false)).toEqual(visual);
	};
	await expectMoment(before,S,.75,.35);
	await expectMoment(before,2*S,1,.5);
	await expectMoment(before,3*S,1.25,.65);
	const rightRef = editor.timeline.splitElements({ elements:[ref],splitTime:(2*S) as never })[0];
	expect(rightRef.elementId).not.toBe(ref.elementId);
	const after = editor.scenes.getActiveScene().tracks;
	const left = track().elements.find(e=>e.id===ref.elementId)!;
	const right = track().elements.find(e=>e.id===rightRef.elementId)!;
	await expectMoment(after,S,.75,.35);
	await expectMoment(after,2*S,1,.5); // exact half-open split boundary, only right effect layer is active
	await expectMoment(after,3*S,1.25,.65);
	const newPath = buildEffectParamPath({ effectId:right.id,paramKey:"exposure" });
	const pairs = (element:typeof right,path:import("@/animation/types").EffectParamPath) => (element.animations?.[path] as {keys:Array<{time:number;value:number}>}|undefined)?.keys.map(k=>[k.time,k.value]);
	expect(pairs(left,oldPath)).toEqual([[0,.5],[2*S,1]]);
	expect(pairs(right,newPath)).toEqual([[0,1],[2*S,1.5]]);
	expect(right.animations?.[oldPath]).toBeUndefined();
	expect(pairs(right,siblingPath)).toEqual([[0,.5],[2*S,.8]]);
	expect(left.effects).toEqual(original.effects);
	expect(right.effects).toEqual(original.effects);
	expect(left.params).toEqual(original.params);
	expect(right.params).toEqual(original.params);
	// Toggling just the split right primary must not hide the sibling, and undo restores both passes.
	editor.timeline.toggleClipEffect({ ...rightRef,effectId:right.id });
	const bypass = await render(editor.scenes.getActiveScene().tracks,3*S,true);
	expect(bypass.map(p=>p.shader)).toEqual(["studio.sharpen"]);
	expect(bypass[0].value).toBeCloseTo(.65,5);
	expect(await render(editor.scenes.getActiveScene().tracks,3*S,false)).toEqual(bypass);
	editor.command.undo();
	await expectMoment(editor.scenes.getActiveScene().tracks,3*S,1.25,.65);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	editor.command.redo();
	const reexecuted = editor.scenes.getActiveScene().tracks;
	await expectMoment(reexecuted,3*S,1.25,.65);
	const newRight = track().elements.find(e=>e.startTime===2*S)!;
	expect(pairs(newRight,buildEffectParamPath({effectId:newRight.id,paramKey:"exposure"}))).toEqual([[0,1],[2*S,1.5]]);
});

test.each(["duplicate", "paste", "paste over"] as const)("copying a primary standalone effect with %s preserves independent animation", async (method) => {
	const { editor } = setup();
	const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { buildEffectParamPath, getElementKeyframes } = await import("@/animation");
	const layer = elements.buildEffectElement({ effectType:"studio.color", startTime:0 as never,duration:(2*S) as never });
	editor.timeline.insertElement({ element:{...layer,params:{look:"none",exposure:.25}},placement:{mode:"auto",trackType:"effect",newTrack:true} });
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const layers = () => tracks().overlay.filter(t=>t.type==="effect").flatMap(t=>t.elements.map(element=>({trackId:t.id,element})));
	const ref = {trackId:layers()[0].trackId,elementId:layers()[0].element.id};
	const sibling = editor.timeline.addClipEffect({...ref,effectType:"studio.sharpen",params:{amount:.3}});
	for (const [effectId,paramKey,first,last] of [[ref.elementId,"exposure",.5,1.5],[sibling,"amount",.2,.8]] as const) {
		editor.timeline.upsertEffectParamKeyframe({...ref,effectId,paramKey,time:0 as never,value:first});
		editor.timeline.upsertEffectParamKeyframe({...ref,effectId,paramKey,time:(2*S) as never,value:last});
	}
	const before = tracks(),source=layers()[0].element;
	const path=(id:string,key:string)=>buildEffectParamPath({effectId:id,paramKey:key});
	const originalKeyframes=getElementKeyframes({animations:source.animations});
	editor.selection.setSelectedElements({elements:[ref]});
	if(method==="duplicate") {
		expect(editor.timeline.duplicateElements({elements:[ref]})).toHaveLength(1);
	} else {
		expect(editor.clipboard.copy()).toBe(true);
		expect(editor.clipboard.paste({time:(2*S) as never,...(method==="paste over"?{mode:"over" as const}:{})})).toBe(true);
	}
	const dest=layers().find(({element})=>element.id!==source.id)!.element;
	expect(dest.startTime).toBe((2*S) as never);
	const canvas={width:320,height:180} as unknown as OffscreenCanvas;
	const renderer={
		width:320,height:180,fps:{numerator:30,denominator:1},
		videoCache:{getFrameAt:async()=>({canvas,timestamp:0,duration:1/30}),shownFrame:()=>({canvas,timestamp:0,duration:1/30})},
	} as unknown as import("@/services/renderer/canvas-renderer").CanvasRenderer;
	const media:MediaAsset={...aiAsset("source","fixture"),width:320,height:180,fps:30};
	const resolve=async(state:typeof before,tick:number,isPreview:boolean)=>{
		const scene=sceneBuilder.buildScene({tracks:state,mediaAssets:[media],duration:4*S,canvasSize:{width:320,height:180},background:{type:"color",color:"#000000"},isPreview});
		const outcome=await resolveRenderTree({node:scene,renderer,time:tick,strict:!isPreview});
		expect(outcome.issues).toEqual([]);
		return scene.children.filter((n):n is InstanceType<typeof EffectLayerNode>=>n instanceof EffectLayerNode).flatMap(n=>(n.resolved?.passes??[]).map(p=>({shader:p.shader,value:(p.uniforms.u_params as number[]|undefined)?.[0]})));
	};
	const expected=await resolve(before,S,true);
	expect(expected.map(p=>p.shader)).toEqual(["studio.color","studio.sharpen"]);
	expect(expected[0].value).toBeCloseTo(1,5);
	expect(expected[1].value).toBeCloseTo(.5,5);
	const pasted=tracks();
	expect(await resolve(pasted,3*S,true)).toEqual(expected);
	expect(await resolve(pasted,3*S,false)).toEqual(expected);
	const keys=getElementKeyframes({animations:dest.animations});
	expect(keys.filter(k=>k.propertyPath===path(dest.id,"exposure")).map(k=>[k.time,k.value])).toEqual([[0,.5],[2*S,1.5]]);
	expect(keys.filter(k=>k.propertyPath===path(sibling,"amount")).map(k=>[k.time,k.value])).toEqual([[0,.2],[2*S,.8]]);
	expect(keys.every(k=>!originalKeyframes.some(old=>old.id===k.id))).toBe(true);
	expect(dest.animations?.[path(source.id,"exposure")]).toBeUndefined();
	expect(dest.params).toEqual(source.params);
	expect(dest.effects).toEqual(source.effects);
	expect(layers().find(x=>x.element.id===source.id)?.element).toEqual(source);
	editor.command.undo();
	expect(tracks()).toEqual(before);
	editor.command.redo();
	expect(await resolve(tracks(),3*S,true)).toEqual(expected);
});

test.each(["Paste Over residual", "range export slice"] as const)("%s keeps keyed primary effect ownership at both cut boundaries", async (method) => {
	const { editor } = setup();
	const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { buildEffectParamPath } = await import("@/animation");
	const { planSliceTracksToRange } = await import("@/in-out/slice");
	const layer=elements.buildEffectElement({effectType:"studio.color",startTime:0 as never,duration:(4*S) as never});
	editor.timeline.insertElement({element:{...layer,params:{look:"none",exposure:.25}},placement:{mode:"auto",trackType:"effect",newTrack:true}});
	const track=()=>editor.scenes.getActiveScene().tracks.overlay.find(t=>t.type==="effect"&&t.elements.some(e=>e.effectType==="studio.color"))!;
	const ref={trackId:track().id,elementId:track().elements[0].id};
	const sibling=editor.timeline.addClipEffect({...ref,effectType:"studio.sharpen",params:{amount:.3}});
	for(const [effectId,paramKey,first,last] of [[ref.elementId,"exposure",.5,1.5],[sibling,"amount",.2,.8]] as const){
		editor.timeline.upsertEffectParamKeyframe({...ref,effectId,paramKey,time:0 as never,value:first});
		editor.timeline.upsertEffectParamKeyframe({...ref,effectId,paramKey,time:(4*S) as never,value:last});
	}
	if(method==="Paste Over residual"){
		const cover=elements.buildEffectElement({effectType:"studio.sharpen",startTime:(4*S) as never,duration:S as never});
		editor.timeline.insertElement({element:{...cover,params:{amount:.7}},placement:{mode:"auto",trackType:"effect",newTrack:true}});
		const coverTrack=editor.scenes.getActiveScene().tracks.overlay.find(t=>t.type==="effect"&&t.id!==ref.trackId)!;
		editor.selection.setSelectedElements({elements:[{trackId:coverTrack.id,elementId:coverTrack.elements[0].id}]});
		expect(editor.clipboard.copy()).toBe(true);
	}
	const before=editor.scenes.getActiveScene().tracks;
	const canvas={width:320,height:180} as unknown as OffscreenCanvas;
	const renderer={
		width:320,height:180,fps:{numerator:30,denominator:1},
		videoCache:{getFrameAt:async()=>({canvas,timestamp:0,duration:1/30}),shownFrame:()=>({canvas,timestamp:0,duration:1/30})},
	} as unknown as import("@/services/renderer/canvas-renderer").CanvasRenderer;
	const media:MediaAsset={...aiAsset("source","fixture"),width:320,height:180,fps:30};
	const resolve=async(state:typeof before,tick:number,isPreview:boolean)=>{
		const scene=sceneBuilder.buildScene({tracks:state,mediaAssets:[media],duration:5*S,canvasSize:{width:320,height:180},background:{type:"color",color:"#000000"},isPreview});
		const outcome=await resolveRenderTree({node:scene,renderer,time:tick,strict:!isPreview});
		expect(outcome.issues).toEqual([]);
		return scene.children.filter((n):n is InstanceType<typeof EffectLayerNode>=>n instanceof EffectLayerNode).flatMap(n=>(n.resolved?.passes??[]).map(p=>({shader:p.shader,value:(p.uniforms.u_params as number[]|undefined)?.[0]})));
	};
	const expected=await resolve(before,3*S,true);
	expect(expected.map(p=>p.shader)).toEqual(["studio.color","studio.sharpen"]);
	expect(expected[0].value).toBeCloseTo(1.25,5);
	expect(expected[1].value).toBeCloseTo(.65,5);
	expect(await resolve(before,3*S,false)).toEqual(expected);
	let after:typeof before;
	let rightAt:number;
	if(method==="Paste Over residual"){
		const ranges=editor.clipboard.previewOverwrite({ targetTrackId:ref.trackId,time:S as never });
		expect(ranges.length).toBeGreaterThan(0);
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("committed");
		after=editor.scenes.getActiveScene().tracks;
		rightAt=3*S;
	}else{
		after=planSliceTracksToRange({tracks:before,range:{start:(2*S) as never,end:(4*S) as never},fps:{numerator:30,denominator:1}});
		rightAt=S;
	}
	const assertPasses = (actual: Awaited<ReturnType<typeof resolve>>, wanted: Awaited<ReturnType<typeof resolve>>) => {
		expect(actual.map(p=>p.shader)).toEqual(wanted.map(p=>p.shader));
		for(let i=0;i<wanted.length;i++) expect(actual[i].value).toBeCloseTo(wanted[i].value!, 8);
	};
	assertPasses(await resolve(after,rightAt,true),expected);
	assertPasses(await resolve(after,rightAt,false),expected);
	const right=after.overlay.filter(t=>t.type==="effect").flatMap(t=>t.elements).find(e=>e.effectType==="studio.color"&&e.id!==ref.elementId)!;
	const path=buildEffectParamPath({effectId:right.id,paramKey:"exposure"});
	const pairs=(p:typeof path)=>(right.animations?.[p] as {keys:Array<{time:number;value:number}>}|undefined)?.keys.map(k=>[k.time,k.value]);
	expect(pairs(path)).toEqual([[0,1],[2*S,1.5]]);
	expect(right.animations?.[buildEffectParamPath({effectId:ref.elementId,paramKey:"exposure"})]).toBeUndefined();
	expect(pairs(buildEffectParamPath({effectId:sibling,paramKey:"amount"}))).toEqual([[0,.5],[2*S,.8]]);
	if(method==="Paste Over residual"){
		const left=await resolve(after,S/2,true);
		assertPasses(left,[{shader:"studio.color",value:.625},{shader:"studio.sharpen",value:.275}]);
		const cover=await resolve(after,1.5*S,true);
		expect(cover.map(p=>p.shader)).toEqual(["studio.sharpen"]);
		expect(cover[0].value).toBeCloseTo(.7,5);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		editor.command.redo();
		assertPasses(await resolve(editor.scenes.getActiveScene().tracks,rightAt,true),expected);
	}else{
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		assertPasses(await resolve(after,0,false),await resolve(before,2*S,true));
	}
});
