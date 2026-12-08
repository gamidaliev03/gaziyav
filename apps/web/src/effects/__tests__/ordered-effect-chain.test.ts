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
		expect((html.match(/data-ai-step-open=/g) ?? []).length).toBe(2);
	});

	test("Inspector keeps nonadjacent effects of the same type in execution order", () => {
		const { editor, trackId, elementId, clip } = setup();
		for (const effectType of ["studio.shake", "studio.zoomBlur", "studio.handheld"]) {
			expect(applyOrdinary.applyEffectToSelection({ effectType })).toBe(1);
		}
		editor.timeline.reorderClipEffects({ trackId, elementId, fromIndex: -1, toIndex: 1 });
		const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(effectsTab.ClipEffectsTab, { element: clip(), trackId })));
		expect([...html.matchAll(/data-clip-effect="([^"]+)"/g)].map((item) => item[1])).toEqual(["studio.shake", "studio.zoomBlur", "studio.handheld"]);
		expect([...html.matchAll(/data-effect-section="([^"]+)"/g)].map((item) => item[1])).toEqual(["Camera", "Blur", "Camera"]);
	});
});
