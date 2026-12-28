import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

// A grade node's reset (right-click the node in the grading window → «Reset») must take the node's animation with
// it: the node's numbers are read through its keys, so a reset that leaves the keys keeps the old values alive on
// the timeline and the node stays animated.

let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let gradeEdit: typeof import("@/colour/grade/edit");
let keys: typeof import("@/colour/grade/gallery/keys");
let grade: typeof import("@/effects/definitions/studio/grade");
const S = 120000;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	gradeEdit = await import("@/colour/grade/edit");
	keys = await import("@/colour/grade/gallery/keys");
	grade = await import("@/effects/definitions/studio/grade");
});

describe("a grade node's reset", () => {
	function setup() {
		const { EditorCore } = core;
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
		const scene = buildDefaultScene({ name: "Main", isMain: true });
		editor.project.setActiveProject({
			project: {
				metadata: { id: "s1", name: "S1", createdAt: new Date(0), updatedAt: new Date(0) },
				scenes: [scene],
				currentSceneId: scene.id,
				settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
				version: 1,
			} as unknown as import("@/project/types").TProject,
		});
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
		const trackId = editor.scenes.getActiveScene().tracks.main.id;
		const built = elements.buildElementFromMedia({ mediaId: "m", mediaType: "video", name: "C", duration: (8 * S) as never, startTime: 0 as never });
		editor.timeline.insertElement({ element: { ...built, sourceDuration: 8 * S } as never, placement: { mode: "explicit", trackId } as never });
		const main = () => editor.scenes.getActiveScene().tracks.main;
		const clip = main().elements[0];
		const nodeA = { id: "node-a", type: grade.GRADE_EFFECT_TYPE, params: { gainM: 2, mix: 100 }, enabled: true };
		const nodeB = { id: "node-b", type: grade.GRADE_EFFECT_TYPE, params: { gainM: 1, mix: 100 }, enabled: true };
		editor.timeline.updateTracks(
			gradeEdit.withEffects(editor.scenes.getActiveScene().tracks, { kind: "clip", trackId, element: clip, effect: null }, (effects) => [...effects, nodeA, nodeB]),
		);
		return { editor, trackId, main, clip };
	}

	const animations = (element: unknown): Record<string, unknown> =>
		((element as { animations?: Record<string, unknown> }).animations ?? {}) as Record<string, unknown>;

	test("an adjustment layer keys its first corrector in one edit and keeps animation through duplicate, remove, undo and copy/paste", async () => {
		const { editor, clip, trackId } = setup();
		const { gradeOf, pasteGrade } = await import("../clipboard");
		const { bakeInputOf } = await import("../gallery/actions");
		const built = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: built, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const track = editor.scenes.getActiveScene().tracks.overlay.find((t) => t.type === "effect")!;
		const target = { kind: "layer" as const, trackId: track.id, element: track.elements[0] };
		const id = gradeEdit.firstNodeId(target);
		const depth = editor.command.depth();
		keys.togglePaletteKey(target, id, ["gainM"]);
		expect(editor.command.depth()).toBe(depth + 1);
		expect(keys.paletteKeyState(target, id, ["gainM"])).toEqual({ enabled: true, animated: true, keyed: true });
		editor.command.undo();
		expect(gradeEdit.gradeNodes(target)).toEqual([]);
		editor.command.redo();
		keys.keyedNodeEdit(target, id, { current: null }).apply({ gainM: 2 });
		expect(bakeInputOf(target).nodes[0].gainM).toBe(2);
		editor.timeline.addClipEffect({ trackId: track.id, elementId: target.element.id, effectType: "studio.sharpen" });
		const other = gradeEdit.addNode(target)!;
		const stack = () => gradeEdit.findElement(editor.scenes.getActiveScene().tracks, target) as import("@/timeline").EffectElement;
		const withSharpenBetween = stack().effects!;
		const sharpen = withSharpenBetween.find((effect) => effect.type === "studio.sharpen")!;
		editor.timeline.reorderClipEffects({ trackId: track.id, elementId: target.element.id, fromIndex: withSharpenBetween.indexOf(sharpen), toIndex: 1 });
		expect(stack().effects?.map((e) => e.id)).toEqual([id, sharpen.id, other]);
		const copyId = gradeEdit.duplicateNode(target, id)!;
		expect(stack().effects?.map((e) => e.id)).toEqual([id, copyId, sharpen.id, other]);
		expect(copyId).not.toBe(id);
		expect(keys.keyedNodeParams(target, copyId)?.gainM).toBe(2);
		gradeEdit.removeNode(target, id);
		expect(stack().effects?.map((e) => e.id)).toEqual([copyId, sharpen.id, other]);
		expect(keys.isNodeAnimated(target, id)).toBe(false);
		expect(keys.isNodeAnimated(target, copyId)).toBe(true);
		editor.command.undo();
		expect(keys.isNodeAnimated(target, id)).toBe(true);
		const clipTarget = { kind: "clip" as const, trackId, element: clip, effect: null };
		gradeEdit.removeNode(target, other);
		const copied = gradeOf(target);
		expect(copied.nodes.every((node) => !!node.keys?.gainM)).toBe(true);
		expect(pasteGrade([clipTarget], copied)).toBe(1);
		const clipGrade = gradeOf(clipTarget);
		expect(clipGrade.nodes.map((n) => n.params)).toEqual(copied.nodes.map((n) => n.params));
		const idsInGrade = (g: typeof clipGrade) => g.nodes.flatMap((n) => (n.keys?.gainM as { keys: Array<{ id: string }> }).keys.map((key) => key.id));
		const keyIds = [...idsInGrade(copied), ...idsInGrade(clipGrade)];
		expect(new Set(keyIds).size).toBe(keyIds.length);
		expect(pasteGrade([target], clipGrade)).toBe(1);
		for (const node of gradeEdit.gradeNodes(target)) expect(keys.keyedNodeParams(target, node.id)?.gainM).toBe(2);
		expect(keys.isNodeAnimated(target, id)).toBe(false);
	});

	test("the reset gives the defaults back and takes the node's own keys with it", () => {
		const { editor, trackId, main, clip } = setup();
		editor.timeline.upsertKeyframes({
			keyframes: [
				{ trackId, elementId: clip.id, propertyPath: "effects.node-a.params.gainM", time: 0 as never, value: 3 },
				{ trackId, elementId: clip.id, propertyPath: "effects.node-a.params.gainM", time: (4 * S) as never, value: 5 },
				{ trackId, elementId: clip.id, propertyPath: "effects.node-b.params.gainM", time: 0 as never, value: 2 },
			],
		});
		expect(Object.keys(animations(main().elements[0]))).toContain("effects.node-a.params.gainM");

		const target = { kind: "clip" as const, trackId, element: main().elements[0], effect: null };
		gradeEdit.resetNode(target, "node-a");

		const element = main().elements[0];
		// the node's own keys are gone; the other node keeps its
		expect(Object.keys(animations(element))).not.toContain("effects.node-a.params.gainM");
		expect(Object.keys(animations(element))).toContain("effects.node-b.params.gainM");
		// the node is at its defaults, and it reads as the defaults at the playhead
		const gainDefault = grade.gradeEffect.params.find((p) => p.key === "gainM")?.default as number;
		const node = (element as { effects?: Array<{ id: string; params: Record<string, number> }> }).effects?.find((e) => e.id === "node-a");
		expect(node?.params.gainM).toBe(gainDefault);
		expect(keys.keyedNodeParams(target, "node-a")?.gainM).toBe(gainDefault);
		expect(keys.isNodeAnimated(target, "node-a")).toBe(false);
		expect(keys.isNodeAnimated(target, "node-b")).toBe(true);
	});

	test("replacing a mixed clip/layer grade with a neutral grade removes former Color keys but keeps other effects and their order", async () => {
		const { editor, trackId, main, clip } = setup();
		const ref = { trackId, elementId: clip.id };
		const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const overlay = () => editor.scenes.getActiveScene().tracks.overlay.find(t => t.type === "effect")!;
		const lref = { trackId: overlay().id, elementId: overlay().elements[0].id };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { look: "night", exposure: 0.4 } });
		editor.timeline.updateClipEffectParams({ ...lref, effectId: lref.elementId, params: { exposure: 0.6 } });
		const setupGrain = (target: typeof ref) => {
			const id = editor.timeline.addClipEffect({ ...target, effectType: "studio.grain" });
			editor.timeline.upsertEffectParamKeyframe({ ...target, effectId: id, paramKey: "amount", time: 0 as never, value: 0.3 });
			return id;
		};
		const grainId = setupGrain(ref), layerGrainId = setupGrain(lref);
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: colorId, paramKey: "exposure", time: 0 as never, value: 0.2 });
		editor.timeline.upsertEffectParamKeyframe({ ...lref, effectId: lref.elementId, paramKey: "exposure", time: 0 as never, value: 0.8 });
		editor.timeline.reorderClipEffects({ ...ref, fromIndex: main().elements[0].effects!.length - 1, toIndex: 0 });
		const before = editor.scenes.getActiveScene().tracks;
		editor.selection.setSelectedElements({ elements: [ref, lref] });
		const colorPath = `effects.${colorId}.params.exposure` as const;
		const grainPath = `effects.${grainId}.params.amount` as const;
		const keyFor = (propertyPath: typeof colorPath | typeof grainPath) => ({
			...ref, propertyPath, keyframeId: (main().elements[0].animations![propertyPath] as { keys: Array<{ id: string }> }).keys[0].id,
		});
		const colorSelection = keyFor(colorPath), grainSelection = keyFor(grainPath);
		editor.selection.setSelectedKeyframes({ keyframes: [colorSelection, grainSelection], anchorKeyframe: colorSelection });
		const { pasteGrade, selectedTargets } = await import("../clipboard");
		expect(selectedTargets()).toHaveLength(2);
		const stepDepth = editor.command.depth();
		expect(pasteGrade(selectedTargets(), { color: null, nodes: [] })).toBe(2);
		expect(editor.command.getLastCommitStatus()).toBe("committed");
		expect(editor.command.depth()).toBe(stepDepth + 1);
		const current = editor.scenes.getActiveScene().tracks;
		expect(main().elements[0].effects!.map(e => e.id)).toEqual([grainId]);
		expect(overlay().elements[0].effects!.map(e => e.id)).toEqual([layerGrainId]);
		expect(Object.keys(main().elements[0].animations ?? {})).toEqual([`effects.${grainId}.params.amount`]);
		expect(Object.keys(overlay().elements[0].animations ?? {})).toEqual([`effects.${layerGrainId}.params.amount`]);
		expect(editor.selection.getSelectedKeyframes()).toEqual([grainSelection]);
		expect(editor.selection.getKeyframeSelectionAnchor()).toBeNull();
		const { storageService } = await import("@/services/storage/service");
		const serialized = JSON.stringify(storageService.serializeProject({ project: { ...editor.project.getActive(), scenes: editor.scenes.getScenes() } }));
		const restored = storageService.deserializeProject({ serializedProject: JSON.parse(serialized) });
		const savedMain = restored.scenes[0].tracks.main.elements[0];
		const savedLayer = restored.scenes[0].tracks.overlay[0].elements[0];
		expect(savedMain.effects).toEqual(main().elements[0].effects);
		expect(savedMain.animations).toEqual(main().elements[0].animations);
		expect(savedLayer.effects).toEqual(overlay().elements[0].effects);
		expect(savedLayer.animations).toEqual(overlay().elements[0].animations);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.selection.getSelectedKeyframes()).toEqual([colorSelection, grainSelection]);
		expect(editor.selection.getKeyframeSelectionAnchor()).toEqual(colorSelection);
		editor.command.redo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(current);
		expect(editor.selection.getSelectedKeyframes()).toEqual([grainSelection]);
	});


	test("pasting a grade rechecks retained selections, skips a locked layer and accurately reports the one editable clip", async () => {
		const { editor, trackId, main, clip } = setup();
		const ref = { trackId, elementId: clip.id };
		const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const overlay = () => editor.scenes.getActiveScene().tracks.overlay.find(t => t.type === "effect")!;
		editor.selection.setSelectedElements({ elements: [ref, { trackId: overlay().id, elementId: overlay().elements[0].id }] });
		const { pasteGrade, selectedTargets } = await import("../clipboard");
		const captured = selectedTargets();
		const { toggleTrackLock } = await import("@/timeline/track-lock");
		toggleTrackLock(editor, overlay().id);
		const before = overlay();
		const depth = editor.command.depth();
		expect(pasteGrade(captured, { color: { exposure: 0.8 }, nodes: [] })).toBe(1);
		expect(editor.command.getLastCommitStatus()).toBe("committed");
		expect(main().elements[0].effects!.find(e => e.type === "studio.color")?.params.exposure).toBe(0.8);
		expect(overlay()).toEqual(before);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(main().elements[0].effects!.some(e => e.type === "studio.color")).toBe(false);
		expect(overlay()).toEqual(before);
	});


	test("copying a bypassed Color grade between a clip and an adjustment layer preserves the bypass both ways", async () => {
		const { editor, trackId, main, clip } = setup();
		const ref = { trackId, elementId: clip.id };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { look: "night", exposure: 0.45 } });
		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId });
		const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const overlay = () => editor.scenes.getActiveScene().tracks.overlay.find(t => t.type === "effect")!;
		const lref = { trackId: overlay().id, elementId: overlay().elements[0].id };
		const { gradeOf, pasteGrade } = await import("../clipboard");
		const { resolveElementColorTarget } = await import("@/effects/components/adjustment-view");
		const sourceTarget = () => resolveElementColorTarget(ref.trackId, main().elements[0])!;
		const layerTarget = () => resolveElementColorTarget(lref.trackId, overlay().elements[0])!;
		const copied = gradeOf(sourceTarget());
		expect(pasteGrade([layerTarget()], copied)).toBe(1);
		expect(overlay().elements[0].primaryEffectEnabled).toBe(false);
		expect(overlay().elements[0].params).toMatchObject({ look: "night", exposure: 0.45 });
		const grainId = editor.timeline.addClipEffect({ ...lref, effectType: "studio.grain" });
		const { buildScene } = await import("@/services/renderer/scene-builder");
		const { EffectLayerNode } = await import("@/services/renderer/nodes/effect-layer-node");
		for (const isPreview of [true,false]) {
			const tree = buildScene({ tracks: editor.scenes.getActiveScene().tracks, mediaAssets: [], duration: 4 * S as never, canvasSize: { width: 640, height: 360 },
				background: { type: "color", color: "#000" }, isPreview });
			expect(tree.children.filter(node => node instanceof EffectLayerNode).map(node => node.params.effectId)).not.toContain(lref.elementId);
			expect(tree.children.filter(node => node instanceof EffectLayerNode).map(node => node.params.effectId)).toContain(grainId);
		}
		editor.timeline.toggleClipEffect({ ...ref, effectId: colorId });
		expect(main().elements[0].effects!.find(e => e.id === colorId)?.enabled).toBe(true);
		expect(pasteGrade([sourceTarget()], gradeOf(layerTarget()))).toBe(1);
		expect(main().elements[0].effects!.find(e => e.id === colorId)?.enabled).toBe(false);
		editor.command.undo();
		expect(main().elements[0].effects!.find(e => e.id === colorId)?.enabled).toBe(true);
		editor.command.redo();
		expect(main().elements[0].effects!.find(e => e.id === colorId)?.enabled).toBe(false);
	});

	test("copying animated Color replaces the recipient's former keys, remaps IDs and retains unrelated effects", async () => {
		const { editor, trackId, main, clip } = setup();
		const ref = { trackId, elementId: clip.id };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { exposure: 0.3 } });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: colorId, paramKey: "exposure", time: 0 as never, value: 0.25 });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: colorId, paramKey: "exposure", time: S as never, value: 0.5 });
		const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
		editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
		const overlay = () => editor.scenes.getActiveScene().tracks.overlay.find(t => t.type === "effect")!;
		const lref = { trackId: overlay().id, elementId: overlay().elements[0].id };
		const grain = editor.timeline.addClipEffect({ ...lref, effectType: "studio.grain" });
		editor.timeline.upsertEffectParamKeyframe({ ...lref, effectId: grain, paramKey: "amount", time: 0 as never, value: 0.7 });
		editor.timeline.updateClipEffectParams({ ...lref, effectId: lref.elementId, params: { exposure: 0.6 } });
		editor.timeline.upsertEffectParamKeyframe({ ...lref, effectId: lref.elementId, paramKey: "exposure", time: 0 as never, value: 1.5 });
		const path = `effects.${lref.elementId}.params.exposure`;
		const sourcePath = `effects.${colorId}.params.exposure`;
		const grainPath = `effects.${grain}.params.amount`;
		const keyList = (element: import("@/timeline").TimelineElement, key: string) => (element.animations![key] as { keys: Array<{ id: string; time: number; value: number }> }).keys;
		const old = overlay().elements[0];
		expect(Object.keys(old.animations ?? {})).toContain(path);
		const former = keyList(old, path)[0], grainKey = keyList(old, grainPath)[0];
		const selection = { ...lref, propertyPath: path, keyframeId: former.id }, kept = { ...lref, propertyPath: grainPath, keyframeId: grainKey.id };
		editor.selection.setSelectedElements({ elements: [lref] });
		editor.selection.setSelectedKeyframes({ keyframes: [selection, kept], anchorKeyframe: selection });
		const { gradeOf, pasteGrade } = await import("../clipboard");
		const { resolveElementColorTarget } = await import("@/effects/components/adjustment-view");
		const target = resolveElementColorTarget(lref.trackId, overlay().elements[0])!;
		const sourceTarget = resolveElementColorTarget(ref.trackId, main().elements[0])!;
		const copied = gradeOf(sourceTarget);
		expect(pasteGrade([target], copied)).toBe(1);
		const saved = overlay().elements[0], pastedKeys = keyList(saved, path), sourceKeys = keyList(main().elements[0], sourcePath);
		expect(pastedKeys.map(k=>[k.time,k.value])).toEqual(sourceKeys.map(k=>[k.time,k.value]));
		expect(pastedKeys.every(k=>!sourceKeys.some(s=>s.id===k.id)&&k.id!==former.id)).toBe(true);
		expect(keyList(saved, grainPath)).toEqual([grainKey]);
		expect(editor.selection.getSelectedKeyframes()).toEqual([kept]);
		expect(editor.selection.getKeyframeSelectionAnchor()).toBeNull();
		const { storageService } = await import("@/services/storage/service");
		const persisted = storageService.deserializeProject({ serializedProject: JSON.parse(JSON.stringify(storageService.serializeProject({ project: { ...editor.project.getActive(), scenes: editor.scenes.getScenes() } }))) });
		expect(persisted.scenes[0].tracks.overlay[0].elements[0].animations).toEqual(saved.animations);
		editor.command.undo();
		expect(overlay().elements[0]).toEqual(old);
		expect(editor.selection.getSelectedKeyframes()).toEqual([selection,kept]);
		editor.command.redo();
		expect(overlay().elements[0]).toEqual(saved);
		expect(editor.selection.getSelectedKeyframes()).toEqual([kept]);
	});



	test.each(["clip", "layer"] as const)("ordinary Color controls edit the animated exposure shown at the playhead on a %s", async (kind) => {
		const { editor, clip, trackId } = setup();
		let ref = { trackId, elementId: clip.id };
		let effectId: string;
		if (kind === "layer") {
			const layer = elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never });
			editor.timeline.insertElement({ element: layer, placement: { mode: "auto", trackType: "effect", newTrack: true } });
			const track = editor.scenes.getActiveScene().tracks.overlay.find(t => t.type === "effect")!;
			ref = { trackId: track.id, elementId: track.elements[0].id };
			effectId = ref.elementId;
			editor.timeline.updateClipEffectParams({ ...ref, effectId, params: { exposure: 0.3 } });
		} else {
			effectId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { exposure: 0.3 } });
		}
		const { resolveElementColorTarget, targetParams } = await import("@/effects/components/adjustment-view");
		const { findElementOnTrack } = await import("@/timeline/element-index");
		const { resolveEffectParamsAtTime } = await import("@/animation");
		const read = () => findElementOnTrack({ tracks: editor.scenes.getActiveScene().tracks, ...ref })!.element;
		const target = () => resolveElementColorTarget(ref.trackId, read())!;
		for (const [time, value] of [[0, 0.5], [2 * S, 1.5]]) editor.timeline.upsertEffectParamKeyframe({
			...ref, effectId, paramKey: "exposure", time: time as never, value,
		});
		const at = (localTime: number) => resolveEffectParamsAtTime({
			effectId, params: targetParams(target()), animations: read().animations, localTime,
		}).exposure;
		editor.playback.seek({ time: S as never });
		expect(Number(editor.playback.getCurrentTime())).toBe(S);
		expect(at(S)).toBe(1);
		const before = read();
		const depth = editor.command.depth();
		gradeEdit.colourEdit(target(), { current: null }).apply({ exposure: 2, contrast: 12 });
		expect(at(S)).toBe(2);
		expect(at(0)).toBe(0.5);
		expect(at(2 * S)).toBe(1.5);
		expect(targetParams(target()).exposure).toBe(0.3);
		expect(targetParams(target()).contrast).toBe(12);
		expect(editor.command.depth()).toBe(depth + 1);
		const after = read();
		editor.command.undo();
		expect(read()).toEqual(before);
		editor.command.redo();
		expect(read()).toEqual(after);

		expect(gradeEdit.isColourAnimated(target())).toBe(true);
		for (const [time, value] of [[0, 0.5], [S, 2], [2 * S, 1.5]]) {
			editor.playback.seek({ time: time as never });
			expect(gradeEdit.colourParamsAtPlayhead(target()).exposure).toBe(value);
		}
		editor.playback.seek({ time: S as never });
		const drag = { current: null };
		const edit = gradeEdit.colourEdit(target(), drag);
		edit.start();
		edit.preview({ exposure: 2.5 });
		edit.preview({ contrast: 40 });
		expect(read()).toEqual(after); // preview never silently saves a key
		expect(editor.command.depth()).toBe(depth + 1);
		expect(gradeEdit.colourParamsAtPlayhead(target())).toMatchObject({ exposure: 2.5, contrast: 40 });
		const { colorEffect } = await import("@/effects/definitions/studio/color");
		const { resolveEffectPasses } = await import("@/effects");
		const pass = resolveEffectPasses({ definition: colorEffect, effectParams: gradeEdit.colourParamsAtPlayhead(target()), width: 640, height: 360 })[0];
		expect((pass.uniforms.u_params as number[])[0]).toBe(2.5);
		editor.timeline.discardPreview();
		edit.end();
		expect(read()).toEqual(after);
		expect(editor.command.depth()).toBe(depth + 1);

		edit.start();
		edit.preview({ exposure: 2.25 });
		edit.end();
		expect(at(S)).toBe(2.25);
		expect(editor.command.depth()).toBe(depth + 2);
		editor.command.undo();
		expect(read()).toEqual(after);
		const { toggleTrackLock } = await import("@/timeline/track-lock");
		toggleTrackLock(editor, ref.trackId);
		const lockedDepth = editor.command.depth();
		edit.start();
		edit.preview({ exposure: 3 });
		edit.end();
		edit.apply({ exposure: 3 });
		expect(editor.command.depth()).toBe(lockedDepth);
		expect(read()).toEqual(after);
	});

	/** Capture the actual file produced by the public download action, without opening a browser or writing a user file. */
	function captureDownload(action: () => void): File {
		let blob: Blob | undefined;
		const anchor = { href: "", download: "", click() {} };
		const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const create = spyOn(URL, "createObjectURL").mockImplementation(value => {
			if (!(value instanceof Blob)) throw new Error("Expected a downloadable Blob");
			blob = value;
			return "blob:synthetic-grade-download";
		});
		const revoke = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
		Object.defineProperty(globalThis, "document", { configurable: true, value: {
			createElement: () => anchor, body: { appendChild() {}, removeChild() {} },
		} });
		try {
			action();
			expect(blob).toBeDefined();
			expect(anchor.download).not.toBe("");
			return new File([blob!], anchor.download, { type: blob!.type });
		} finally {
			create.mockRestore();
			revoke.mockRestore();
			if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	}

	function animatedSparseGrade() {
		const { editor, clip, main, trackId } = setup();
		const ref = { trackId, elementId: clip.id };
		const colorId = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color" })!;
		const color = main().elements[0].effects!.find(effect => effect.id === colorId)!;
		const node = main().elements[0].effects!.find(effect => effect.id === "node-a")!;
		editor.timeline.updateElements({ updates: [{ ...ref, patch: { effects: [
			{ ...color, params: { look: "none" } }, { ...node, params: { mix: 100 } },
		] } }] });
		for (const [effectId, paramKey, first, last] of [[colorId, "exposure", 0.5, 1.5], ["node-a", "gainM", 1, 2]] as const) {
			editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: 0 as never, value: first });
			editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: (2 * S) as never, value: last });
		}
		editor.playback.seek({ time: S as never });
		const target = { kind: "clip" as const, trackId, element: main().elements[0], effect: main().elements[0].effects!.find(effect=>effect.id===colorId)! };
		return { editor, target, main };
	}

	test("the downloaded .cube uses keyed Color and grading node values at the playhead, even if saved bases are sparse", async () => {
		const { editor, target, main } = animatedSparseGrade();
		const { exportCube } = await import("../gallery/actions");
		const { gradeFunction } = await import("../gallery/exchange");
		const { parseCube, sampleCube } = await import("@/effects/luts/cube");
		const { colourParamsAtPlayhead } = await import("@/effects/components/adjustment-view");
		const color = colourParamsAtPlayhead(target);
		const node = keys.keyedNodeParams(target, "node-a")!;
		expect(color.exposure).toBe(1);
		expect(node.gainM).toBe(1.5);
		const input = [0.25, 0.25, 0.25] as [number,number,number];
		const expected = gradeFunction({ color, nodes: [node] }).fn(input);
		const before = main().elements[0];
		const depth = editor.command.depth();
		const file = captureDownload(() => exportCube(target));
		expect(file.name).toEndWith(".cube");
		const output = sampleCube(parseCube(await file.text()), ...input);
		for (const i of [0,1,2]) expect(output[i]).toBeCloseTo(expected[i], 4);
		expect(main().elements[0]).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
	});

	test("the downloaded ASC .cdl uses the grading node's visible keyed values rather than its base", async () => {
		const { editor, target, main } = animatedSparseGrade();
		const { exportCdl } = await import("../gallery/actions");
		const { parseCdl, nodeToCdl } = await import("../gallery/exchange");
		const visible = keys.keyedNodeParams(target, "node-a")!;
		expect(visible.gainM).toBe(1.5);
		const expected = nodeToCdl(visible, "node-a");
		const before = main().elements[0];
		const depth = editor.command.depth();
		const file = captureDownload(() => exportCdl(target, "node-a"));
		expect(file.name).toEndWith(".cdl");
		const [actual] = parseCdl(await file.text());
		for (const i of [0,1,2]) {
			expect(actual.slope[i]).toBeCloseTo(expected.slope[i], 5);
			expect(actual.offset[i]).toBeCloseTo(expected.offset[i], 5);
			expect(actual.power[i]).toBeCloseTo(expected.power[i], 5);
		}
		expect(actual.saturation).toBeCloseTo(expected.saturation, 5);
		expect(main().elements[0]).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
	});


	test("paste grade on a shorter clip samples its boundary and cannot navigate to an off-clip key", async () => {
		const { editor, clip, trackId, main } = setup();
		const { gradeOf, pasteGrade } = await import("../clipboard");
		const { keyStepper } = await import("@/components/editor/panels/properties/hooks/apply-params");
		const { getElementKeyframes, buildEffectParamPath } = await import("@/animation");
		const { buildScene } = await import("@/services/renderer/scene-builder");
		const { resolveRenderTree } = await import("@/services/renderer/resolve");
		const { VideoNode } = await import("@/services/renderer/nodes/video-node");
		const ref = { trackId, elementId: clip.id };
		const sourceColor = editor.timeline.addClipEffect({ ...ref, effectType: "studio.color", params: { look: "none" } });
		editor.timeline.toggleClipEffect({ ...ref, effectId: "node-b" });
		editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId: "node-b", paramKey: "gainM", time: S as never, value: 1.5 });
		for (const [effectId, paramKey, first, last] of [[sourceColor, "exposure", .5, 1.5], ["node-a", "gainM", 1, 3]] as const) {
			editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: 0 as never, value: first });
			editor.timeline.upsertEffectParamKeyframe({ ...ref, effectId, paramKey, time: (4 * S) as never, value: last });
		}
		const insert = (name: string, start: number, duration: number) => {
			const built = elements.buildElementFromMedia({ mediaId: "m", mediaType: "video", name, duration: duration as never, startTime: start as never });
			editor.timeline.insertElement({ element: { ...built, sourceDuration: duration } as never, placement: { mode: "explicit", trackId } as never });
			return main().elements.find(element => element.name === name)!;
		};
		const short = insert("Short", 8 * S, 2 * S);
		insert("Neighbor", 10 * S, 4 * S);
		const shortRef = { trackId, elementId: short.id };
		const grainId = editor.timeline.addClipEffect({ ...shortRef, effectType: "studio.grain", params: { amount: .3 } });
		editor.timeline.upsertEffectParamKeyframe({ ...shortRef, effectId: grainId, paramKey: "amount", time: S as never, value: .5 });
		const oldColor = editor.timeline.addClipEffect({ ...shortRef, effectType: "studio.color", params: { look: "none", exposure: .2 } });
		editor.timeline.upsertEffectParamKeyframe({ ...shortRef, effectId: oldColor, paramKey: "exposure", time: S as never, value: .2 });
		const read = () => main().elements.find(element=>element.id===short.id)!;
		const source = () => main().elements.find(element=>element.id===clip.id)!;
		const target = () => ({ kind: "clip" as const, trackId, element: read(), effect: read().effects?.find(e=>e.type==="studio.color")??null });
		const original = editor.scenes.getActiveScene().tracks;
		const oldGrainKeys = getElementKeyframes({ animations: read().animations }).filter(k=>k.propertyPath.includes(grainId));
		const copied = gradeOf({ kind: "clip", trackId, element: source(), effect: source().effects?.find(e=>e.id===sourceColor)??null });
		const sourceKeys = getElementKeyframes({ animations: source().animations });
		editor.selection.setSelectedElements({ elements: [shortRef] });
		expect(pasteGrade([target()], copied)).toBe(1);
		const after = editor.scenes.getActiveScene().tracks;
		const effect = target().effect!;
		const path = buildEffectParamPath({ effectId: effect.id, paramKey: "exposure" });
		const node = read().effects!.filter(e=>e.type===grade.GRADE_EFFECT_TYPE);
		const gainPath = buildEffectParamPath({ effectId: node[0].id, paramKey: "gainM" });
		// Actual Inspector keyframe navigation should end on this clip's 2s boundary, not the neighbor.
		editor.playback.seek({ time: (read().startTime + S) as never });
		keyStepper({ editor, element: read(), paths: [path], localTime: S as never }).onNext?.();
		expect(Number(editor.playback.getCurrentTime())).toBe(read().startTime + read().duration);
		const pastedKeys = getElementKeyframes({ animations: read().animations });
		const values = (p: string) => pastedKeys.filter(k=>k.propertyPath===p).map(k=>[k.time,k.value]);
		expect(values(path)).toEqual([[0,.5],[2*S,1]]);
		expect(values(gainPath)).toEqual([[0,1],[2*S,2]]);
		expect(values(buildEffectParamPath({ effectId: node[1].id, paramKey: "gainM" }))).toEqual([[S,1.5]]);
		expect(node.map(e=>e.enabled)).toEqual([true,false]);
		expect(pastedKeys.filter(k=>k.propertyPath.includes(grainId))).toEqual(oldGrainKeys);
		const copiedKeys = pastedKeys.filter(k=>k.propertyPath===path||k.propertyPath===gainPath);
		expect(copiedKeys.every(k=>!sourceKeys.some(source=>source.id===k.id))).toBe(true);
		expect(source()).toEqual(original.main.elements.find(e=>e.id===clip.id)!);
		const canvas = { width: 320, height: 180 } as unknown as OffscreenCanvas;
		const renderer = {
			width: 320, height: 180, fps: { numerator: 30, denominator: 1 },
			videoCache: { getFrameAt: async () => ({ canvas, timestamp: 0, duration: 1 / 30 }), shownFrame: () => ({ canvas, timestamp: 0, duration: 1 / 30 }) },
		} as unknown as import("@/services/renderer/canvas-renderer").CanvasRenderer;
		const file = new File(["fixture"],"fixture.mov",{type:"video/quicktime"});
		const media: import("@/media/types").MediaAsset = { id:"m", name:file.name, url:"blob:m", type:"video", duration:8, width:320, height:180, fps:30, file };
		const rendered = async (tracks: typeof after, tick: number, isPreview: boolean) => {
			const scene = buildScene({ tracks, mediaAssets:[media], duration:14*S, canvasSize:{width:320,height:180},background:{type:"color",color:"#000000"},isPreview });
			const result = await resolveRenderTree({ node:scene,renderer,time:tick,strict:!isPreview });
			expect(result.issues).toEqual([]);
			const item = scene.children.find(n=>n instanceof VideoNode&&n.params.elementId===short.id) as InstanceType<typeof VideoNode>;
			const passes = item.resolved?.effectPasses.flat()??[];
			return { passes: passes.map(p=>p.shader), exposure:(passes.find(p=>p.shader==="studio.color")?.uniforms.u_params as number[]|undefined)?.[0] };
		};
		const time = read().startTime+S;
		const visible = await rendered(after,time,true);
		expect(visible.exposure).toBeCloseTo(.75,5);
		expect(visible.passes).toEqual(["studio.grain", "studio.color", "studio.grade"]);
		expect(await rendered(after,time,false)).toEqual(visible);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(original);
		const undone = await rendered(original,time,true);
		expect(undone.exposure).toBeCloseTo(.2,5);
		expect(await rendered(original,time,false)).toEqual(undone);
		editor.command.redo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(after);
		expect(await rendered(after,time,true)).toEqual(visible);
	});

	test("one ⌘Z brings the node's keys back", () => {
		const { editor, trackId, main, clip } = setup();
		editor.timeline.upsertKeyframes({
			keyframes: [{ trackId, elementId: clip.id, propertyPath: "effects.node-a.params.gainM", time: 0 as never, value: 3 }],
		});
		const target = { kind: "clip" as const, trackId, element: main().elements[0], effect: null };
		const depth = editor.command.depth();
		gradeEdit.resetNode(target, "node-a");
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(Object.keys(animations(main().elements[0]))).toContain("effects.node-a.params.gainM");
	});
});
