import { beforeAll, expect, test } from "bun:test";
import { beginTransitionEdit, commitTransitionEdit } from "../edit-session";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let transitions: typeof import("../commands");
let paste: typeof import("@/commands/timeline/clipboard/paste-transition");
let second: number;

beforeAll(async () => {
	await installOpenCutWasm();
	second = (await import("@/wasm")).TICKS_PER_SECOND;
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	transitions = await import("../commands");
	paste = await import("@/commands/timeline/clipboard/paste-transition");
});

function sceneWithClips(patch: Partial<TimelineElement> = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Test", isMain: true });
	const duration = second;
	const base = { name: "Camera", type: "video", mediaId: "camera", duration, params: {}, trimStart: 0, trimEnd: 0 };
	const clips = [
		{ ...base, id: "a", startTime: 0, trimEnd: duration },
		{ ...base, id: "b", startTime: duration, trimStart: duration, ...patch },
		{ ...base, id: "c", startTime: 2 * duration, duration: second / 30 },
	];
	scene.tracks = { ...scene.tracks, main: { ...scene.tracks.main, elements: clips } } as unknown as SceneTracks;
	editor.project.setActiveProject({ project: {
		metadata: { id: "timeline", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 720, height: 1280 }, background: { type: "color", color: "#000000" } },
	} as unknown as TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return { editor, cuts: transitions.listTrackCuts(scene.tracks.main) };
}

test("a transition dragged or pasted onto a one-frame clip keeps the source and adds no history", () => {
	const { editor, cuts: [first, tiny] } = sceneWithClips();
	const type = "pro.transition.zoomPunch";
	expect(transitions.applyTransition({ cut: first, type })).toBe(true);
	const before = editor.scenes.getActiveScene().tracks;
	const depth = editor.command.depth();
	expect(transitions.moveTransition({ from: first, to: tiny })).toBe(false);
	expect(transitions.applyTransition({ cut: tiny, type })).toBe(false);
	const transition = transitions.getTransitions(before.main)[0];
	expect(paste.buildTransitionPasteCommand({ tracks: before, transition, selectedElementIds: [], selectedCut: tiny })).toBeNull();
	expect(editor.command.depth()).toBe(depth);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
});

test("joining a split preserves its original end fade and refuses to discard changes on the right half", () => {
	const { editor, cuts: [unchanged] } = sceneWithClips({ params: { fadeOut: 0.3 } });
	expect(transitions.joinCut(unchanged)).toBe(true);
	expect(editor.scenes.getActiveScene().tracks.main.elements[0].params.fadeOut).toBe(0.3);
	for (const changed of [{ params: { volume: -8 } }, { effects: [{ id: "fx", type: "test" }] }, { animations: { opacity: { keys: [{ id: "k" }] } } }]) {
		const { editor, cuts: [cut] } = sceneWithClips(changed as Partial<TimelineElement>);
		const before = editor.scenes.getActiveScene().tracks;
		expect(transitions.joinCut(cut)).toBe(false);
		expect(editor.scenes.getActiveScene().tracks).toBe(before);
	}
});

test("transition duration preview never saves or changes history and Escape cancels it", async () => {
	const { editor, cuts: [cut] } = sceneWithClips();
	expect(transitions.applyTransition({ cut, type: "pro.transition.zoomPunch" })).toBe(true);
	const before = editor.scenes.getActiveScene().tracks;
	const initial = transitions.getTransitions(before.main)[0].duration;
	const next = initial > second / 2 ? second / 3 : second;
	const depth = editor.command.depth();
	const txn = beginTransitionEdit();
	transitions.previewTransitionPatch(cut, { duration: Math.round(next) }, txn);
	expect(transitions.getTransitions(editor.timeline.getPreviewTracks()!.main)[0].duration).toBe(Math.round(next));
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);
	const { cancelInteraction } = await import("@/editor/cancel-interaction");
	expect(cancelInteraction()).toBe(true);
	commitTransitionEdit(txn);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);

});

test("release of a transition drag after switching scenes never creates an undo step in the new scene", () => {
	const { editor, cuts: [cut] } = sceneWithClips();
	expect(transitions.applyTransition({ cut, type: "pro.transition.zoomPunch" })).toBe(true);
	const next = second;
	const oldScene = editor.scenes.getActiveScene();
	const another = scenes.buildDefaultScene({ name: "Another", isMain: false });
	const secondBefore = another.tracks;
	const stale = beginTransitionEdit();
	transitions.previewTransitionPatch(cut, { duration: Math.round(next) }, stale);
	editor.scenes.setScenes({ scenes: [oldScene, another], activeSceneId: another.id });
	const secondDepth = editor.command.depth();
	commitTransitionEdit(stale);
	expect(editor.scenes.getActiveScene().tracks).toBe(secondBefore);
	expect(editor.command.depth()).toBe(secondDepth);
});

test("a transition edit commits once, keeps its ID and neighbors, and a drag back adds no history", () => {
	const { editor, cuts: [cut] } = sceneWithClips();
	expect(transitions.applyTransition({ cut, type: "pro.transition.zoomPunch" })).toBe(true);
	const before = editor.scenes.getActiveScene().tracks;
	const saved = transitions.getTransitions(before.main)[0];
	const depth = editor.command.depth();
	const edit = beginTransitionEdit();
	transitions.previewTransitionPatch(cut, { duration: second, params: { ...saved.params, strength: 0.5 } }, edit);
	expect(transitions.findCut(cut, editor.timeline.getPreviewTracks())?.transition).toMatchObject({
		id: saved.id, duration: second, params: { strength: 0.5 },
	});
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	commitTransitionEdit(edit);
	commitTransitionEdit(edit); // pointer-up and value-commit can both fire
	const committed = editor.scenes.getActiveScene().tracks;
	expect(editor.command.depth()).toBe(depth + 1);
	expect(transitions.getTransitions(committed.main)[0]).toMatchObject({ id: saved.id, duration: second, params: { strength: 0.5 } });
	expect(committed.main.elements).toEqual(before.main.elements);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	editor.command.redo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(committed);

	const neutral = beginTransitionEdit();
	transitions.previewTransitionPatch(cut, { duration: second / 2 }, neutral);
	transitions.previewTransitionPatch(cut, { duration: second }, neutral);
	commitTransitionEdit(neutral);
	expect(editor.scenes.getActiveScene().tracks).toEqual(committed);
	expect(editor.command.depth()).toBe(depth + 1);
});

test("adjustment-layer parameters preview and cancel through the same transaction, then undo correctly", async () => {
	const { editor } = sceneWithClips();
	const { buildEffectElement } = await import("@/timeline/element-utils");
	const { applyLayerTransition, findLayer, previewLayerTransitionPatch } = await import("../layer-commands");
	editor.timeline.insertElement({ element: buildEffectElement({ effectType: "studio.color", startTime: 0 as never }), placement: { mode: "auto", trackType: "effect", newTrack: true } });
	const track = editor.scenes.getActiveScene().tracks.overlay.find(t => t.type === "effect")!;
	const layer = { trackId: track.id, elementId: track.elements[0].id };
	expect(applyLayerTransition({ layer, type: "pro.transition.zoomPunch" })).toBe(true);
	const before = editor.scenes.getActiveScene().tracks;
	const transition = findLayer(before, layer)!.transition!;
	const depth = editor.command.depth();
	const read = (tracks: SceneTracks | null) => tracks && findLayer(tracks, layer)?.transition;
	const txn = beginTransitionEdit();
	previewLayerTransitionPatch(layer, transition, { strength: 0.4 }, txn);
	expect(read(editor.timeline.getPreviewTracks())?.params.strength).toBe(0.4);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	const { cancelInteraction } = await import("@/editor/cancel-interaction");
	expect(cancelInteraction()).toBe(true);
	// Events from the cancelled pointer cannot start another edit.
	previewLayerTransitionPatch(layer, transition, { strength: 0.8 }, txn);
	commitTransitionEdit(txn);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);
	const another = beginTransitionEdit();
	previewLayerTransitionPatch(layer, transition, { strength: 0.25 }, another);
	commitTransitionEdit(another);
	expect(read(editor.scenes.getActiveScene().tracks)?.params.strength).toBe(0.25);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(read(editor.scenes.getActiveScene().tracks)).toEqual(transition);
});
