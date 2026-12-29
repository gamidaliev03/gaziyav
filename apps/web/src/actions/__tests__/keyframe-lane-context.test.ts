import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore as EditorInstance } from "@/core";
import type { TProject } from "@/project/types";
import type { TScene } from "@/timeline/types";
import type { FocusedLane } from "@/timeline/keyframes/lanes-store";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let elements: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let lanes: typeof import("@/timeline/keyframes/lanes-store");
let keys: typeof import("@/animation/keyframe-query");
let toggle: typeof import("@/actions/use-keyframe-actions").toggleKeyframesAtPlayhead;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	elements = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	lanes = await import("@/timeline/keyframes/lanes-store");
	keys = await import("@/animation/keyframe-query");
	({ toggleKeyframesAtPlayhead: toggle } = await import("@/actions/use-keyframe-actions"));
});

afterEach(() => {
	lanes.useKeyframeLanesStore.getState().setFocus(null);
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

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

const at = (s: number) => wasm.mediaTimeFromSeconds({ seconds: s });
const atOne = (editor: EditorInstance) => keys.getElementKeyframes({ animations: editor.scenes.getActiveScene().tracks.main.elements[0].animations }).filter(key => key.time === at(1)).map(key => key.propertyPath).sort();

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Original", isMain: true });
	activate(editor, project("original", [scene]));
	const trackId = scene.tracks.main.id;
	editor.timeline.insertElement({
		element: elements.buildElementFromMedia({ mediaId: "synthetic-still", mediaType: "image", name: "Synthetic", duration: at(4), startTime: at(0) }),
		placement: { mode: "explicit", trackId },
	});
	const elementId = editor.scenes.getActiveScene().tracks.main.elements[0].id;
	editor.timeline.upsertKeyframes({ keyframes: [
		{ trackId, elementId, propertyPath: "opacity", time: at(0), value: 1 },
		{ trackId, elementId, propertyPath: "opacity", time: at(2), value: .5 },
		{ trackId, elementId, propertyPath: "transform.rotate", time: at(0), value: 0 },
		{ trackId, elementId, propertyPath: "transform.rotate", time: at(2), value: 30 },
	] });
	const a = editor.scenes.getActiveScene(), b = { ...structuredClone(a), id: "same-clip-sibling", name: "Sibling", isMain: false };
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	const ref: FocusedLane = { trackId, elementId, propertyPath: "opacity" };
	lanes.useKeyframeLanesStore.getState().setFocus(ref);
	const select = () => { editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] }); editor.playback.seek({ time: at(1) }); };
	return { editor, a, b, ref, select };
}

function normalToggle(editor: EditorInstance) {
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	toggle(editor); // same helper as actual Alt+Shift+K registry handler
	expect(atOne(editor)).toEqual(["opacity", "transform.rotate"]);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
}

test("an old lane focus must not restrict a sibling timeline with matching track and element IDs", async () => {
	const { editor, b, select } = fixture();
	await editor.scenes.switchToScene({ sceneId: b.id });
	select();
	normalToggle(editor);
	expect(lanes.getFocusedLane()).toBeNull();
});

test("a copied project retains element IDs but never inherits the previous project's focused lane", () => {
	const { editor, a, select } = fixture();
	const destination = project("copied-project", [structuredClone(a)]);
	activate(editor, destination);
	select();
	normalToggle(editor);
	expect(lanes.getFocusedLane()).toBeNull();
});

test("closing and reopening matching project/scene/element IDs must not resurrect a lane pick", () => {
	const { editor, a, select } = fixture();
	const destination = project("original", [structuredClone(a)]);
	const revision = editor.project.getSessionRevision();
	editor.project.closeProject();
	expect(editor.project.getSessionRevision()).toBeGreaterThan(revision);
	activate(editor, destination);
	select();
	normalToggle(editor);
	expect(lanes.getFocusedLane()).toBeNull();
});

test("returning to A without an intervening toggle does not resurrect its lane pick", async () => {
	const { editor, a, b, select } = fixture();
	await editor.scenes.switchToScene({ sceneId: b.id });
	await editor.scenes.switchToScene({ sceneId: a.id });
	select();
	normalToggle(editor);
	expect(lanes.getFocusedLane()).toBeNull();
});

test("explicit lane focus from the current scene persists through ordinary edits and only keys that lane", () => {
	const { editor, select, ref } = fixture();
	const before = editor.scenes.getActiveScene().tracks;
	editor.scenes.updateSceneTracks({ tracks: { ...before } });
	editor.project.setActiveProject({ project: editor.project.getActive()! });
	select();
	expect(lanes.getFocusedLane()).toEqual(ref);
	const depth = editor.command.depth();
	toggle(editor);
	expect(atOne(editor)).toEqual(["opacity"]);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	expect(lanes.getFocusedLane()).toEqual(ref);
});
