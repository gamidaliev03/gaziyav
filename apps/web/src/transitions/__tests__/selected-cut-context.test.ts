import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore as EditorInstance } from "@/core";
import type { TProject } from "@/project/types";
import type { SceneTracks, TScene } from "@/timeline/types";
import type { CutRef } from "../commands";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let transitions: typeof import("../commands");
let whyNot: typeof import("@/actions/preconditions").whyNot;
let second: number;

beforeAll(async () => {
	await installOpenCutWasm();
	second = (await import("@/wasm")).TICKS_PER_SECOND;
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	transitions = await import("../commands");
	({ whyNot } = await import("@/actions/preconditions"));
});

afterEach(() => {
	transitions.useSelectedCut.getState().setCut(null);
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

const ref: CutRef = { trackId: "legacy-track", fromElementId: "legacy-left", toElementId: "legacy-right" };

// Legacy scenes are allowed to reuse track/element IDs. The transition IDs are deliberately distinct.
function scene(id: string, transitionId: string, isMain: boolean): TScene {
	const result = { ...scenes.buildDefaultScene({ name: id, isMain }), id };
	const clip = {
		name: "Camera", type: "video", mediaId: "camera", duration: second * 4,
		params: {}, trimStart: 0, trimEnd: 0,
	};
	result.tracks = {
		...result.tracks,
		main: {
			...result.tracks.main,
			id: ref.trackId,
			elements: [
				{ ...clip, id: ref.fromElementId, startTime: 0 },
				{ ...clip, id: ref.toElementId, startTime: second * 4 },
			],
			transitions: [{ id: transitionId, type: "gl.transition.fade", duration: second, params: {}, fromElementId: ref.fromElementId, toElementId: ref.toElementId }],
		},
	} as unknown as SceneTracks;
	return result;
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

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scene("A", "A-transition", true);
	const b = scene("B", "B-transition", false);
	activate(editor, project("project-A", [a, b]));
	return { editor, a, b };
}

function expectedTransition(editor: EditorInstance, expected: string) {
	expect(transitions.getTransitions(editor.scenes.getActiveScene().tracks.main).map(x => x.id)).toEqual([expected]);
}

function selectedDelete() {
	// Same explicit selected-cut branch and precondition as the ordinary Delete action.
	const picked = transitions.useSelectedCut.getState().cut;
	if (picked && !whyNot("delete-selected") && transitions.findCut(picked)?.transition) {
		transitions.removeTransition(picked);
		transitions.useSelectedCut.getState().setCut(null);
	}
}

test("switching scene cannot bind a selected transition to a same-ID cut in a sibling scene", async () => {
	const { editor, a, b } = fixture();
	transitions.useSelectedCut.getState().setCut(ref);
	expect(transitions.findCut(ref)?.transition?.id).toBe("A-transition");
	const depth = editor.command.depth();
	await editor.scenes.switchToScene({ sceneId: b.id });
	const stale = transitions.useSelectedCut.getState().cut;
	selectedDelete();
	// Assert history and actual tracks before inspecting the store: a leaked reference would remove B.
	expectedTransition(editor, "B-transition");
	expect(editor.command.depth()).toBe(depth);
	expect(stale).toBeNull();
	expect(whyNot("delete-selected")).not.toBeNull();
	// A new explicit pick on B is still a legitimate Delete target.
	transitions.useSelectedCut.getState().setCut(ref);
	const beforeB = editor.scenes.getActiveScene().tracks;
	selectedDelete();
	expect(transitions.getTransitions(editor.scenes.getActiveScene().tracks.main)).toEqual([]);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(beforeB);
	await editor.scenes.switchToScene({ sceneId: a.id });
	expect(transitions.useSelectedCut.getState().cut).toBeNull();
	expectedTransition(editor, "A-transition");
});

test("switching project with equal scene and clip IDs releases the old pick, even before scene publication", () => {
	const { editor } = fixture();
	transitions.useSelectedCut.getState().setCut(ref);
	const destination = project("project-B", [scene("A", "foreign-transition", true)]);
	editor.project.setActiveProject({ project: destination });
	const stale = transitions.useSelectedCut.getState().cut;
	editor.scenes.setScenes({ scenes: destination.scenes, activeSceneId: destination.currentSceneId });
	selectedDelete();
	expectedTransition(editor, "foreign-transition");
	expect(editor.command.depth()).toBe(0);
	expect(stale).toBeNull();
});

test("clearing and reopening the same project/scene IDs does not resurrect its old cut pick", () => {
	const { editor } = fixture();
	const p = project("project-A", [scene("A", "reopened-transition", true)]);
	transitions.useSelectedCut.getState().setCut(ref);
	const revision = editor.project.getSessionRevision();
	editor.project.closeProject();
	expect(editor.project.getSessionRevision()).toBeGreaterThan(revision);
	activate(editor, p);
	selectedDelete();
	expectedTransition(editor, "reopened-transition");
	expect(transitions.useSelectedCut.getState().cut).toBeNull();
	expect(editor.command.depth()).toBe(0);
});

test("same-scene notifications preserve the current cut; explicit Delete and Undo remain exact", () => {
	const { editor } = fixture();
	transitions.useSelectedCut.getState().setCut(ref);
	const before = editor.scenes.getActiveScene().tracks;
	editor.scenes.updateSceneTracks({ tracks: { ...before } });
	editor.project.setActiveProject({ project: editor.project.getActive()! });
	expect(transitions.useSelectedCut.getState().cut).toEqual(ref);
	expect(whyNot("delete-selected")).toBeNull();
	const depth = editor.command.depth();
	selectedDelete();
	expect(transitions.getTransitions(editor.scenes.getActiveScene().tracks.main)).toEqual([]);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});

test("a clip pick still clears the cut in the current EditorCore instance", () => {
	const { editor } = fixture();
	transitions.useSelectedCut.getState().setCut(ref);
	editor.selection.setSelectedElements({ elements: [{ trackId: ref.trackId, elementId: ref.fromElementId }] });
	expect(transitions.useSelectedCut.getState().cut).toBeNull();
	expect(editor.selection.getSelectedElements()).toEqual([{ trackId: ref.trackId, elementId: ref.fromElementId }]);
});

test("authoritative same-ID restore releases selected cut before the next real ripple Delete", async () => {
	const { editor } = fixture();
	const { deleteSelectionWithNotice } = await import("@/actions/delete-notice");
	transitions.useSelectedCut.getState().setCut(ref);
	expect(transitions.findCut(ref)?.transition?.id).toBe("A-transition");
	const session = editor.project.getSessionRevision(), activation = editor.scenes.getActivationRevision();
	const restored = project("project-A", [scene("A", "restored-cut-transition", true)]);
	// Exact active timeline publication methods used by version/recovery restore.
	// Unlike normal project switch, the project session ID is intentionally unchanged.
	editor.command.clear();
	editor.project.setActiveProject({ project: restored });
	editor.scenes.initializeScenes({ scenes: restored.scenes, currentSceneId: restored.currentSceneId });
	expect(editor.project.getSessionRevision()).toBe(session);
	expect(editor.scenes.getActivationRevision()).toBeGreaterThan(activation);
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	deleteSelectionWithNotice(editor, true);
	expectedTransition(editor, "restored-cut-transition");
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	expect(transitions.useSelectedCut.getState().cut).toBeNull();
	// Fresh explicit transition pick does remove the intended restored transition; Undo exact.
	transitions.useSelectedCut.getState().setCut(ref);
	deleteSelectionWithNotice(editor, true);
	expect(transitions.getTransitions(editor.scenes.getActiveScene().tracks.main)).toEqual([]);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});

test("Copy after authoritative replacement of a same-ID timeline does not capture the restored transition implicitly", () => {
	const { editor } = fixture();
	editor.selection.setSelectedElements({ elements: [{ trackId: ref.trackId, elementId: ref.fromElementId }] });
	expect(editor.clipboard.copy()).toBe(true);
	const clipboard = () => ({ entry: editor.clipboard.getEntry(), rev: editor.clipboard.getRevision(), marker: editor.clipboard.getMarker() });
	const old = clipboard();
	editor.selection.clearSelection();
	transitions.useSelectedCut.getState().setCut(ref);
	const restored = project("project-A", [scene("A", "restored-copy-transition", true)]);
	editor.project.setActiveProject({ project: restored });
	editor.scenes.initializeScenes({ scenes: restored.scenes, currentSceneId: restored.currentSceneId });
	const prior = editor.scenes.getActiveScene().tracks;
	expect(editor.clipboard.copy()).toBe(false);
	expect(clipboard()).toEqual(old);
	expect(editor.scenes.getActiveScene().tracks).toBe(prior);
	transitions.useSelectedCut.getState().setCut(ref);
	expect(editor.clipboard.copy()).toBe(true);
	expect(editor.clipboard.getEntry()?.type).toBe("transition");
	expect(editor.clipboard.getRevision()).toBe(old.rev + 1);
});
