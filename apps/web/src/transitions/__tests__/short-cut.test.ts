import { beforeAll, expect, test } from "bun:test";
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
