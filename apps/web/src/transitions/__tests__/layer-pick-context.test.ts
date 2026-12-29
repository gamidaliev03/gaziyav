import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore as EditorInstance } from "@/core";
import type { TProject } from "@/project/types";
import type { SceneTracks, TScene } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let elements: typeof import("@/timeline/element-utils");
let commands: typeof import("../layer-commands");
let picks: typeof import("../layer-selection");
let cuts: typeof import("../commands");
let second: number;

beforeAll(async () => {
	await installOpenCutWasm();
	second = (await import("@/wasm")).TICKS_PER_SECOND;
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	elements = await import("@/timeline/element-utils");
	commands = await import("../layer-commands");
	picks = await import("../layer-selection");
	cuts = await import("../commands");
});

afterEach(() => {
	picks.useSelectedLayerTransition.getState().setLayer(null);
	cuts.useSelectedCut.getState().setCut(null);
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

const ref = { trackId: "legacy-effect-track", elementId: "legacy-adjustment" };
const cut = { trackId: "legacy-main", fromElementId: "left", toElementId: "right" };

function scene(id: string, transitionId: string, isMain: boolean, locked = false): TScene {
	const s = { ...scenes.buildDefaultScene({ name: id, isMain }), id };
	const clip = (id: string, startTime: number) => ({
		id, name: id, type: "video", mediaId: "camera", duration: second * 4,
		startTime, trimStart: 0, trimEnd: 0, params: {},
	});
	const layer = {
		...elements.buildEffectElement({ effectType: "studio.color", startTime: 0 as never }),
		id: ref.elementId, startTime: 0, duration: 4 * second,
		transition: { id: transitionId, type: "pro.transition.zoomPunch", params: { strength: 1, flash: 0.5 } },
	};
	s.tracks = {
		main: { ...s.tracks.main, id: cut.trackId, elements: [clip("left", 0), clip("right", second * 4)] },
		overlay: [{ id: ref.trackId, name: "Adjustment", type: "effect", hidden: false, locked, elements: [layer] }],
		audio: [],
	} as unknown as SceneTracks;
	return s;
}

function project(id: string, list: TScene[]): TProject {
	return {
		metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: list, currentSceneId: list[0].id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
	} as unknown as TProject;
}

function activate(editor: EditorInstance, p: TProject) {
	editor.project.setActiveProject({ project: p });
	editor.scenes.setScenes({ scenes: p.scenes, activeSceneId: p.currentSceneId });
}

function fixture(locked = false) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scene("A", "A-layer-transition", true, locked);
	const b = scene("B", "B-layer-transition", false);
	activate(editor, project("project-A", [a, b]));
	return { editor, a, b };
}

function transition(editor: EditorInstance) {
	return commands.findLayer(editor.scenes.getActiveScene().tracks, ref)?.transition?.id ?? null;
}

/** The explicit target of the old inspector Delete branch, also the pick a fresh render would expose. */
function selectedDelete(editor: EditorInstance) {
	const picked = picks.useSelectedLayerTransition.getState().layer;
	if (picked && picks.layerWithTransition(editor.scenes.getActiveScene().tracks, picked) && editor.selection.getActiveSelectionKind() === null) {
		commands.removeLayerTransition(picked);
		picks.useSelectedLayerTransition.getState().setLayer(null);
	}
}

test("a selected adjustment-layer transition cannot bind to a same-ID layer in a different timeline", async () => {
	const { editor, a, b } = fixture();
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	const depth = editor.command.depth();
	await editor.scenes.switchToScene({ sceneId: b.id });
	const stale = picks.useSelectedLayerTransition.getState().layer;
	selectedDelete(editor);
	expect(transition(editor)).toBe("B-layer-transition");
	expect(editor.command.depth()).toBe(depth);
	expect(stale).toBeNull();
	await editor.scenes.switchToScene({ sceneId: a.id });
	expect(transition(editor)).toBe("A-layer-transition");
	expect(picks.useSelectedLayerTransition.getState().layer).toBeNull();
});

test("an equal-ID layer in another project or reopened session cannot inherit the selected transition", () => {
	const { editor } = fixture();
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	const p = project("project-B", [scene("A", "foreign-layer-transition", true)]);
	editor.project.setActiveProject({ project: p });
	const stale = picks.useSelectedLayerTransition.getState().layer;
	editor.scenes.setScenes({ scenes: p.scenes, activeSceneId: p.currentSceneId });
	selectedDelete(editor);
	expect(transition(editor)).toBe("foreign-layer-transition");
	expect(stale).toBeNull();
	expect(editor.command.depth()).toBe(0);

	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	const revision = editor.project.getSessionRevision();
	editor.project.closeProject();
	expect(editor.project.getSessionRevision()).toBeGreaterThan(revision);
	activate(editor, project("project-B", [scene("A", "reopened-layer-transition", true)]));
	selectedDelete(editor);
	expect(transition(editor)).toBe("reopened-layer-transition");
	expect(picks.useSelectedLayerTransition.getState().layer).toBeNull();
	expect(editor.command.depth()).toBe(0);
});

test("same-scene notifications keep the selected transition, ordinary Delete and Undo exact", () => {
	const { editor } = fixture();
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	editor.scenes.updateSceneTracks({ tracks: { ...before } });
	editor.project.setActiveProject({ project: editor.project.getActive()! });
	expect(picks.useSelectedLayerTransition.getState().layer).toEqual(ref);
	selectedDelete(editor);
	expect(transition(editor)).toBeNull();
	expect(commands.findLayer(editor.scenes.getActiveScene().tracks, ref)).not.toBeNull();
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});

test("picking a clip or cut releases this editor's adjustment-layer transition selection", () => {
	const { editor } = fixture();
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	editor.selection.setSelectedElements({ elements: [{ trackId: cut.trackId, elementId: cut.fromElementId }] });
	expect(picks.useSelectedLayerTransition.getState().layer).toBeNull();
	expect(editor.selection.getSelectedElements()).toHaveLength(1);

	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	cuts.useSelectedCut.getState().setCut(cut);
	expect(picks.useSelectedLayerTransition.getState().layer).toBeNull();
	expect(cuts.useSelectedCut.getState().cut).toEqual(cut);

	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	expect(cuts.useSelectedCut.getState().cut).toBeNull();
	expect(picks.useSelectedLayerTransition.getState().layer).toEqual(ref);
});


test("an old inspector key listener cannot consume Delete after ownership changed, while a fresh pick works", async () => {
	const { editor, b } = fixture();
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	// Keep the callable from the old inspector render to simulate its passive cleanup not yet running.
	const listenerFromA = picks.deleteSelectedLayerTransition;
	await editor.scenes.switchToScene({ sceneId: b.id });
	const beforeB = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	expect(listenerFromA()).toBe(false);
	expect(transition(editor)).toBe("B-layer-transition");
	expect(editor.command.depth()).toBe(depth);
	expect(editor.scenes.getActiveScene().tracks).toBe(beforeB);

	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	expect(listenerFromA()).toBe(true); // it reads the new explicit pick, not the old render's target
	expect(transition(editor)).toBeNull();
	expect(picks.useSelectedLayerTransition.getState().layer).toBeNull();
	expect(editor.command.depth()).toBe(depth + 1);
	expect(commands.findLayer(editor.scenes.getActiveScene().tracks, ref)).not.toBeNull();
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(beforeB);
});

test("live keyboard Delete consumes a locked layer transition safely, retains its pick, and does not affect clip selection", () => {
	const { editor } = fixture(true);
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	expect(picks.deleteSelectedLayerTransition()).toBe(true);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);
	expect(picks.useSelectedLayerTransition.getState().layer).toEqual(ref);
	editor.selection.setSelectedElements({ elements: [{ trackId: cut.trackId, elementId: cut.fromElementId }] });
	expect(picks.deleteSelectedLayerTransition()).toBe(false);
	expect(editor.selection.getSelectedElements()).toHaveLength(1);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
});

test("authoritative same-ID restore releases adjustment-layer pick before the next actual inspector Delete", () => {
	const { editor } = fixture();
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	const session = editor.project.getSessionRevision(), generation = editor.scenes.getActivationRevision();
	const restored = project("project-A", [scene("A", "restored-layer-transition", true)]);
	editor.command.clear();
	editor.project.setActiveProject({ project: restored });
	editor.scenes.initializeScenes({ scenes: restored.scenes, currentSceneId: restored.currentSceneId });
	expect(editor.project.getSessionRevision()).toBe(session);
	expect(editor.scenes.getActivationRevision()).toBeGreaterThan(generation);
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	const handled = picks.deleteSelectedLayerTransition();
	expect(transition(editor)).toBe("restored-layer-transition");
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	expect(handled).toBe(false);
	expect(picks.useSelectedLayerTransition.getState().layer).toBeNull();
	// The fresh pick is valid and its Delete/Undo still only touches the transition.
	expect(picks.selectLayerTransition(ref.elementId)).toBe(true);
	expect(picks.deleteSelectedLayerTransition()).toBe(true);
	expect(transition(editor)).toBeNull();
	expect(commands.findLayer(editor.scenes.getActiveScene().tracks, ref)).not.toBeNull();
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});
