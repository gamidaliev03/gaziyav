import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "./wasm-setup";
import type { TProject } from "@/project/types";
import type { ElementRef, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let utils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let groups: typeof import("@/timeline/groups");
let selection: typeof import("@/timeline/hooks/element/use-element-selection");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	utils = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	groups = await import("@/timeline/groups");
	selection = await import("@/timeline/hooks/element/use-element-selection");
});

function fixture({ crossTrack = false } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic", isMain: true });
	const project = {
		metadata: { id: "duplicate-group-fixture", name: "Fixture", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const sec = (s: number) => wasm.mediaTimeFromSeconds({ seconds: s });
	const trackId = scene.tracks.main.id;
	editor.timeline.insertElement({
		element: utils.buildElementFromMedia({ mediaId: "A", mediaType: "image", name: "A", duration: sec(4), startTime: sec(0) }),
		placement: { mode: "explicit", trackId },
	});
	if (crossTrack) {
		editor.timeline.insertElement({
			element: utils.buildTextElement({ raw: { name: "B", duration: sec(2) }, startTime: sec(0) }),
			placement: { mode: "auto" },
		});
		const row = editor.scenes.getActiveScene().tracks.overlay.find(track => track.type === "text")!;
		// Occupy the slot following B, so Duplicate must create a new track for its copy.
		editor.timeline.insertElement({
			element: utils.buildTextElement({ raw: { name: "Obstacle", duration: sec(2) }, startTime: sec(2) }),
			placement: { mode: "explicit", trackId: row.id },
		});
	} else {
		editor.timeline.insertElement({
			element: utils.buildElementFromMedia({ mediaId: "B", mediaType: "image", name: "B", duration: sec(4), startTime: sec(4) }),
			placement: { mode: "explicit", trackId },
		});
	}
	const items = () => {
		const t = editor.scenes.getActiveScene().tracks;
		return [...t.overlay, t.main, ...t.audio].flatMap(track => (track.elements as TimelineElement[]).map(element => ({ trackId: track.id, elementId: element.id, element })));
	};
	const refFor = (name: string): ElementRef => {
		const { trackId, elementId } = items().find(x => x.element.name === name)!;
		return { trackId, elementId };
	};
	const refs = [refFor("A"), refFor("B")];
	editor.selection.setSelectedElements({ elements: refs });
	expect(groups.groupSelection(editor)).toBe(true);
	const byRef = (ref: ElementRef) => items().find(x => x.trackId === ref.trackId && x.elementId === ref.elementId)!.element;
	const groupId = byRef(refs[0]).groupId;
	expect(groupId).toBeTruthy();
	expect(byRef(refs[1]).groupId).toBe(groupId);
	const snapshot = () => JSON.parse(JSON.stringify(editor.scenes.getActiveScene().tracks));
	return { editor, refs, groupId, byRef, snapshot, items, close: () => core.EditorCore.reset() };
}

test.each([false,true])("Duplicate of a complete group preserves the new group independently (%s cross-track)", (crossTrack) => {
	const f = fixture({ crossTrack });
	try {
		const before = f.snapshot();
		const depth = f.editor.command.depth();
		const copies = f.editor.timeline.duplicateElements({ elements: f.refs });
		expect(copies).toHaveLength(2);
		expect(f.editor.command.depth()).toBe(depth+1);
		const oldIds = f.refs.map(ref=>ref.elementId).sort();
		const newIds = copies.map(ref=>ref.elementId).sort();
		expect(newIds.every(id=>!oldIds.includes(id))).toBe(true);
		// An actual plain click uses the same group expansion as the UI (and later drag or Delete).
		selection.clickSelect(f.editor, copies[0], { range: false, toggle: false });
		expect(f.editor.selection.getSelectedElements().map(ref=>ref.elementId).sort()).toEqual(newIds);
		const copiedGroup = f.byRef(copies[0]).groupId;
		expect(copiedGroup).toBeTruthy();
		expect(copiedGroup).not.toBe(f.groupId);
		expect(f.byRef(copies[1]).groupId).toBe(copiedGroup);
		expect(f.refs.map(ref=>f.byRef(ref).groupId)).toEqual([f.groupId,f.groupId]);
		selection.clickSelect(f.editor, f.refs[0], { range: false, toggle: false });
		expect(f.editor.selection.getSelectedElements().map(ref=>ref.elementId).sort()).toEqual(oldIds);
		const after = f.snapshot();
		f.editor.command.undo();
		expect(f.snapshot()).toEqual(before);
		f.editor.command.redo();
		expect(f.snapshot()).toEqual(after);
	} finally { f.close(); }
});

test("duplicating a single member through the command interface creates an ungrouped copy, not a member of the old group", () => {
	const f = fixture();
	try {
		const before = f.snapshot();
		const [copy] = f.editor.timeline.duplicateElements({ elements: [f.refs[0]] });
		selection.clickSelect(f.editor, copy, { range:false, toggle:false });
		expect(f.editor.selection.getSelectedElements()).toEqual([copy]);
		expect(f.byRef(copy).groupId).toBeUndefined();
		expect(f.refs.map(ref=>f.byRef(ref).groupId)).toEqual([f.groupId,f.groupId]);
		f.editor.command.undo();
		expect(f.snapshot()).toEqual(before);
	} finally { f.close(); }
});
