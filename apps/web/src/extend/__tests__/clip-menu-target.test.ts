// The body menu is for clips, not the animation/mask selection left in the inspector.
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { ElementRef } from "@/timeline/types";
import { captureClipMenuTarget, isClipMenuTargetCurrent, previewClipMenuOverwrite, selectMenuClip } from "../clip-menu-target";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let utils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let deletion: typeof import("@/actions/delete-selection");
let keyframe: typeof import("@/commands/timeline/element/keyframes/upsert-keyframe");
let animation: typeof import("@/animation");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	utils = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	deletion = await import("@/actions/delete-selection");
	keyframe = await import("@/commands/timeline/element/keyframes/upsert-keyframe");
	animation = await import("@/animation");
});

function setup() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic", isMain: true });
	const project = {
		metadata: { id: "menu-project", name: "fixture", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 1,
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const trackId = scene.tracks.main.id;
	const sec = (seconds: number) => wasm.mediaTimeFromSeconds({ seconds });
	for (let i = 0; i < 3; i++) editor.timeline.insertElement({
		element: utils.buildElementFromMedia({ mediaId: "synthetic-"+i, mediaType: "image", name: "clip "+i, duration: sec(5), startTime: sec(i*5) }),
		placement: { mode: "explicit", trackId },
	});
	const refs: ElementRef[] = editor.scenes.getActiveScene().tracks.main.elements.map((e) => ({ trackId, elementId: e.id }));
	return { editor, refs, sec };
}

test("Delete from a selected clip body menu addresses the clip, not its selected keyframe", () => {
	const { editor, refs, sec } = setup();
	try {
		const ref = refs[0];
		const propertyPath = "opacity";
		editor.command.execute({ command: new keyframe.UpsertKeyframeCommand({ ...ref, propertyPath, time: sec(1), value: 0.5 }) });
		const e = editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
		const k = animation.getKeyframeAtTime({ animations: e.animations, propertyPath, time: sec(1) })!;
		editor.selection.setSelectedElements({ elements: [ref] });
		editor.selection.setSelectedKeyframes({ keyframes: [{ ...ref, propertyPath, keyframeId: k.id }] });
		expect(editor.selection.getActiveSelectionKind()).toBe("keyframes");
		expect(selectMenuClip(editor, captureClipMenuTarget(editor, ref, .5)!)).toBe(true);
		// The production Delete action routes by this exact selection kind.
		expect(editor.selection.getActiveSelectionKind()).toBe("elements");
		expect(deletion.deleteLiveSelection({ editor })).toBe(1);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map(e=>e.id)).toEqual(refs.slice(1).map(r=>r.elementId));
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks.main.elements.map(e=>e.id)).toEqual(refs.map(r=>r.elementId));
	} finally { core.EditorCore.reset(); }
});

test("a menu preserves its original multiselection rather than another selection made while it was open", () => {
	const { editor, refs } = setup();
	try {
		editor.selection.setSelectedElements({ elements: refs.slice(0,2) });
		const target = captureClipMenuTarget(editor, refs[0], .5)!;
		editor.selection.setSelectedElements({ elements: [refs[2]] });
		expect(selectMenuClip(editor,target)).toBe(true);
		expect(editor.selection.getSelectedElements()).toEqual(refs.slice(0,2));
		expect(deletion.deleteLiveSelection({ editor })).toBe(2);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map(e=>e.id)).toEqual([refs[2].elementId]);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks.main.elements.map(e=>e.id)).toEqual(refs.map(r=>r.elementId));
	} finally { core.EditorCore.reset(); }
});

test("a menu is invalidated when the named clip disappears, not redirected to the live selection", () => {
	const { editor, refs } = setup();
	try {
		const target = captureClipMenuTarget(editor,refs[0],.5)!;
		editor.timeline.deleteElements({ elements: [refs[0]] });
		editor.selection.setSelectedElements({ elements: [refs[2]] });
		const depth = editor.command.depth();
		expect(selectMenuClip(editor,target)).toBe(false);
		expect(editor.selection.getSelectedElements()).toEqual([refs[2]]);
		expect(editor.command.depth()).toBe(depth);
	} finally { core.EditorCore.reset(); }
});

test("switching the active sequence or project invalidates an opened menu even if IDs collide", () => {
	const { editor, refs } = setup();
	try {
		const target = captureClipMenuTarget(editor,refs[0],.5)!;
		const original = editor.scenes.getActiveScene();
		const second = { ...original, id: "different-scene" };
		editor.scenes.setScenes({ scenes: [original, second], activeSceneId: second.id });
		editor.selection.setSelectedElements({ elements:[refs[1]] });
		expect(isClipMenuTargetCurrent(editor,target)).toBe(false);
		expect(selectMenuClip(editor,target)).toBe(false);
		expect(editor.selection.getSelectedElements()).toEqual([refs[1]]);
		editor.scenes.setScenes({ scenes: [original], activeSceneId: original.id });
		const project = editor.project.getActive();
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id:"another-project" } } });
		expect(selectMenuClip(editor,target)).toBe(false);
		expect(editor.selection.getSelectedElements()).toEqual([refs[1]]);
	} finally { core.EditorCore.reset(); }
});


test("right-click on a different clip does not include an unrelated prior selection", () => {
	const { editor, refs } = setup();
	try {
		editor.selection.setSelectedElements({ elements: refs.slice(0, 2) });
		const target = captureClipMenuTarget(editor, refs[2], .7)!;
		expect(target.elements).toEqual([refs[2]]);
		expect(selectMenuClip(editor, target)).toBe(true);
		expect(editor.selection.getSelectedElements()).toEqual([refs[2]]);
		expect(deletion.deleteLiveSelection({ editor })).toBe(1);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map(e=>e.id)).toEqual(refs.slice(0,2).map(r=>r.elementId));
	} finally { core.EditorCore.reset(); }
});

test.each([false, true])("body menu overwrite uses the addressed clip, not an outside playhead (replace=%s)", (replaceRange) => {
	const { editor, refs, sec } = setup();
	try {
		editor.selection.setSelectedElements({ elements: [refs[0]] });
		expect(editor.clipboard.copy()).toBe(true);
		editor.playback.seek({ time: sec(0) });
		const before = editor.scenes.getActiveScene().tracks;
		const depth = editor.command.depth();
		const target = captureClipMenuTarget(editor, refs[1], .3)!;
		const ranges = previewClipMenuOverwrite(editor, target, replaceRange);
		expect(ranges.length).toBeGreaterThan(0);
		expect(Math.min(...ranges.map(r => r.start))).toBe(sec(6.5));
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("committed");
		const after = editor.scenes.getActiveScene().tracks;
		expect(after.main.elements.find(e => e.id === refs[0].elementId)).toEqual(before.main.elements[0]);
		expect(after.main.elements.find(e => e.id === refs[1].elementId)).not.toEqual(before.main.elements[1]);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	} finally { core.EditorCore.reset(); }
});

test("inside the addressed clip, the existing playhead remains the overwrite time", () => {
	const { editor, refs, sec } = setup();
	try {
		editor.selection.setSelectedElements({ elements: [refs[0]] });
		expect(editor.clipboard.copy()).toBe(true);
		editor.playback.seek({ time: sec(6) });
		const target = captureClipMenuTarget(editor, refs[1], .8)!;
		const ranges = previewClipMenuOverwrite(editor, target, false);
		expect(Math.min(...ranges.map(r => r.start))).toBe(sec(6));
		expect(editor.playback.getCurrentTime()).toBe(sec(6));
		editor.clipboard.clearOverwritePreview();
	} finally { core.EditorCore.reset(); }
});

test("clicking the far right edge still previews inside the addressed clip, never its following clip", () => {
	const { editor, refs, sec } = setup();
	try {
		editor.selection.setSelectedElements({ elements: [refs[0]] });
		expect(editor.clipboard.copy()).toBe(true);
		editor.playback.seek({ time: sec(0) });
		const target = captureClipMenuTarget(editor, refs[1], 1)!;
		const ranges = previewClipMenuOverwrite(editor, target, false);
		const start = Math.min(...ranges.map(r => r.start));
		expect(start).toBeGreaterThanOrEqual(sec(5));
		expect(start).toBeLessThan(sec(10));
		expect(start % (Number(sec(1)) / 30)).toBe(0);
		editor.clipboard.clearOverwritePreview();
	} finally { core.EditorCore.reset(); }
});

test("missing or locked addressed clip cannot start an overwrite preview", () => {
	const { editor, refs, sec } = setup();
	try {
		editor.selection.setSelectedElements({ elements: [refs[0]] });
		expect(editor.clipboard.copy()).toBe(true);
		const target = captureClipMenuTarget(editor, refs[1], .3)!;
		editor.timeline.deleteElements({ elements: [refs[1]] });
		expect(previewClipMenuOverwrite(editor, target, false)).toEqual([]);
		editor.command.undo();
		const tracks = editor.scenes.getActiveScene().tracks;
		editor.scenes.updateSceneTracks({ tracks: { ...tracks, main: { ...tracks.main, locked: true } } });
		editor.playback.seek({ time: sec(0) });
		const depth = editor.command.depth();
		expect(previewClipMenuOverwrite(editor, target, true)).toEqual([]);
		expect(editor.command.depth()).toBe(depth);
	} finally { core.EditorCore.reset(); }
});

test("captured body Delete cannot target the same IDs once the project is closed and reopened", () => {
	const { editor, refs } = setup();
	try {
		const target = captureClipMenuTarget(editor, refs[0], .5)!;
		const original = editor.project.getActive()!;
		const cloned = structuredClone(editor.scenes.getActiveScene());
		const reopened = { ...structuredClone(original), scenes: [cloned], currentSceneId: cloned.id };
		const rev = editor.project.getSessionRevision();
		editor.project.closeProject();
		expect(editor.project.getSessionRevision()).toBeGreaterThan(rev);
		editor.project.setActiveProject({ project: reopened });
		editor.scenes.initializeScenes({ scenes: reopened.scenes, currentSceneId: reopened.currentSceneId });
		editor.selection.setSelectedElements({ elements: [refs[2]] });
		const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth(), selected = editor.selection.getSnapshot();
		// Exact production click sequence: select captured body target, execute only if accepted.
		if (selectMenuClip(editor, target)) deletion.deleteLiveSelection({ editor });
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.selection.getSnapshot()).toEqual(selected);
		expect(isClipMenuTargetCurrent(editor, target)).toBe(false);
		const fresh = captureClipMenuTarget(editor, refs[0], .5)!;
		expect(selectMenuClip(editor, fresh)).toBe(true);
		expect(deletion.deleteLiveSelection({ editor })).toBe(1);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	} finally { core.EditorCore.reset(); }
});

test("captured body Paste Over cannot target an authoritatively replaced same-ID timeline", () => {
	const { editor, refs, sec } = setup();
	try {
		editor.selection.setSelectedElements({ elements: [refs[2]] });
		expect(editor.clipboard.copy()).toBe(true);
		const target = captureClipMenuTarget(editor, refs[0], .3)!;
		const scene = structuredClone(editor.scenes.getActiveScene());
		const project = editor.project.getActive()!;
		const revision = editor.project.getSessionRevision();
		// This is the live publish operation used by restoreVersion/applyRecovery, with the same project-ID session.
		editor.project.setActiveProject({ project: { ...project, scenes: [scene] } });
		editor.scenes.initializeScenes({ scenes: [scene], currentSceneId: scene.id });
		expect(editor.project.getSessionRevision()).toBe(revision);
		editor.playback.seek({ time: sec(1) });
		const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
		const ranges = previewClipMenuOverwrite(editor, target, false);
		editor.clipboard.commitActiveOverwritePreview();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(ranges).toEqual([]);
		// Explicit fresh menu after restore with the same IDs works; ordinary timeline updates keep it valid.
		const fresh = captureClipMenuTarget(editor, refs[0], .3)!;
		editor.scenes.updateSceneTracks({ tracks: { ...before } });
		expect(isClipMenuTargetCurrent(editor, fresh)).toBe(true);
		expect(previewClipMenuOverwrite(editor, fresh, false).length).toBeGreaterThan(0);
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("committed");
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	} finally { core.EditorCore.reset(); }
});

test("an old context menu cannot resurrect after switching away and back in the same project", async () => {
	const { editor, refs } = setup();
	try {
		const target = captureClipMenuTarget(editor, refs[0], .5)!;
		const a = editor.scenes.getActiveScene(), b = { ...structuredClone(a), id: "second-scene", isMain: false, nested: true };
		editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
		expect(isClipMenuTargetCurrent(editor, target)).toBe(true); // metadata/list update, not navigation
		await editor.scenes.switchToScene({ sceneId: b.id });
		await editor.scenes.switchToScene({ sceneId: a.id });
		const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
		if (selectMenuClip(editor, target)) deletion.deleteLiveSelection({ editor });
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(isClipMenuTargetCurrent(editor, target)).toBe(false);
	} finally { core.EditorCore.reset(); }
});
