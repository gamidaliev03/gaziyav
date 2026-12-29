import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let transitions: typeof import("@/transitions/commands");
let registry: typeof import("../registry");
let guards: typeof import("../preconditions");
let notices: typeof import("../delete-notice");
let keymaps: typeof import("../keybindings/presets");
let second: number;

beforeAll(async () => {
	await installOpenCutWasm();
	second = (await import("@/wasm")).TICKS_PER_SECOND;
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	transitions = await import("@/transitions/commands");
	registry = await import("../registry");
	guards = await import("../preconditions");
	notices = await import("../delete-notice");
	keymaps = await import("../keybindings/presets");
});

afterEach(() => {
	transitions.useSelectedCut.getState().setCut(null);
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

function fixture({ locked = false, withTransition = true } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic transition", isMain: true });
	const cut = { trackId: scene.tracks.main.id, fromElementId: "left", toElementId: "right" };
	const clip = (id: string, startTime: number) => ({
		id, name: id, type: "video", mediaId: "synthetic-camera", duration: 4 * second,
		startTime, trimStart: startTime, trimEnd: startTime === 0 ? 4 * second : 0, params: {},
	});
	scene.tracks = {
		...scene.tracks,
		main: {
			...scene.tracks.main, locked,
			elements: [clip("left", 0), clip("right", 4 * second)],
			transitions: withTransition ? [{ ...cut, id: "fade", type: "gl.transition.fade", duration: second, params: {} }] : [],
		},
	} as unknown as SceneTracks;
	const project = {
		metadata: { id: "ripple-cut", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.selection.clearSelection();
	transitions.useSelectedCut.getState().setCut(cut);
	// This is the real use-hotkey-actions ripple-delete handler, through its actual action guard.
	const handler = () => { notices.deleteSelectionWithNotice(editor, true); };
	const press = () => {
		registry.bindAction("ripple-delete", handler);
		try { registry.invokeAction("ripple-delete", undefined, "keypress"); }
		finally { registry.unbindAction("ripple-delete", handler); }
	};
	return { editor, cut, press };
}

test.each(["backspace", "delete"] as const)("Final Cut Pro %s removes the selected transition only, then Undo restores it", (key) => {
	const { editor, cut, press } = fixture();
	expect(keymaps.KEYMAP_PRESETS.finalcut.table.find(([, keys]) => keys.includes(key))?.[0]).toBe("ripple-delete");
	expect(editor.selection.getActiveSelectionKind()).toBeNull();
	expect(transitions.findCut(cut)?.transition?.id).toBe("fade");
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	press();
	// Primary proof is actual persisted-in-core geometry/history, not merely guard status.
	expect(transitions.findCut(cut)?.transition).toBeNull();
	expect(editor.scenes.getActiveScene().tracks.main.elements).toEqual(before.main.elements);
	expect(editor.command.depth()).toBe(depth + 1);
	expect(transitions.useSelectedCut.getState().cut).toBeNull();
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
});

test("a locked selected transition refuses both registry and direct ripple-delete, with no history or selection loss", () => {
	const { editor, cut, press } = fixture({ locked: true });
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	press();
	expect(guards.whyNot("ripple-delete")).toBe(guards.WHY.locked);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(transitions.useSelectedCut.getState().cut).toEqual(cut);
	expect(notices.deleteSelectionWithNotice(editor, true)).toBe(0);
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(transitions.useSelectedCut.getState().cut).toEqual(cut);
	expect(editor.command.depth()).toBe(depth);
});

test("plain cut selection or no selection never joins or deletes a clip via ripple-delete", () => {
	const { editor, press } = fixture({ withTransition: false });
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	expect(guards.whyNot("ripple-delete")).toBe(guards.WHY.nothing);
	press();
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);
	transitions.useSelectedCut.getState().setCut(null);
	press();
	expect(editor.scenes.getActiveScene().tracks).toBe(before);
	expect(editor.command.depth()).toBe(depth);
});

test("ordinary selected clip ripple still removes the clip, closes the gap, and undoes exactly", () => {
	const { editor, cut, press } = fixture();
	editor.selection.setSelectedElements({ elements: [{ trackId: cut.trackId, elementId: cut.fromElementId }] });
	expect(transitions.useSelectedCut.getState().cut).toBeNull();
	const before = editor.scenes.getActiveScene().tracks, depth = editor.command.depth();
	press();
	const clips = editor.scenes.getActiveScene().tracks.main.elements;
	expect(clips.map(({ id, startTime }) => ({ id, startTime: Number(startTime) }))).toEqual([{ id: cut.toElementId, startTime: 0 }]);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});
