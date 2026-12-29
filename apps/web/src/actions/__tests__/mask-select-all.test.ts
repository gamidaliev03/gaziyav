import { afterEach, beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MaskableElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let elements: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let masks: typeof import("@/masks/freeform/definition");
let action: typeof import("../select-all-selection");
let notices: typeof import("../delete-notice");
let query: typeof import("@/animation/keyframe-query");
let locks: typeof import("@/timeline/track-lock");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	elements = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	masks = await import("@/masks/freeform/definition");
	action = await import("../select-all-selection");
	notices = await import("../delete-notice");
	query = await import("@/animation/keyframe-query");
	locks = await import("@/timeline/track-lock");
});

afterEach(() => {
	core.EditorCore.peekInstance()?.save.stop();
	core.EditorCore.reset();
});

const sec = (seconds: number) => wasm.mediaTimeFromSeconds({ seconds });

function fixture() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic mask selection", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "r34-mask", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene], currentSceneId: scene.id, version: 1,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.command.isRippleEnabled = false;
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const trackId = tracks().main.id;
	for (const [name, at] of [["A", 0], ["B", 4]] as const) {
		editor.timeline.insertElement({
			element: elements.buildElementFromMedia({ mediaId: name, mediaType: "image", name, duration: sec(4), startTime: sec(at) }),
			placement: { mode: "explicit", trackId },
		});
	}
	const a = tracks().main.elements[0], b = tracks().main.elements[1];
	const refA = { trackId, elementId: a.id }, refB = { trackId, elementId: b.id };
	const defaults = masks.freeformMaskDefinition.buildDefault({} as never);
	const path = ["p1", "p2", "p3", "p4"].map((id, i) => ({ id, x: i % 2 ? .2 : -.2, y: i < 2 ? -.2 : .2, inX: 0, inY: 0, outX: 0, outY: 0 }));
	const mask = (id: string) => ({ ...defaults, id, params: { ...defaults.params, path: structuredClone(path), closed: true } });
	// Reused point IDs on another mask and clip must not widen the selection.
	editor.timeline.updateElements({ updates: [
		{ ...refA, patch: { masks: [mask("target"), mask("other")] } as never },
		{ ...refB, patch: { masks: [mask("other")] } as never },
	] });
	editor.selection.setSelectedElements({ elements: [refA] });
	editor.selection.setSelectedMaskPoints({ selection: { ...refA, maskId: "target", pointIds: ["p2"] } });
	const readMask = (elementId: string, maskId: string) => (tracks().main.elements.find(e => e.id === elementId) as MaskableElement | undefined)?.masks?.find(m => m.id === maskId);
	return { editor, tracks, refA, refB, readMask, pointIds: path.map(p => p.id) };
}

test.each([false, true])("Cmd+A then %s delete acts only on the selected mask, never on either clip", ripple => {
	const f = fixture(), { editor, tracks, refA, refB, readMask } = f;
	const before = tracks(), depth = editor.command.depth();
	expect(editor.selection.getActiveSelectionKind()).toBe("mask-points");
	action.selectAllTimelineSelection(editor);
	const chosen = editor.selection.getSelectedMaskPointSelection();
	const chosenElements = editor.selection.getSelectedElements();
	// Repeating Select All must remain within the same mask rather than widening to all clips.
	action.selectAllTimelineSelection(editor);
	notices.deleteSelectionWithNotice(editor, ripple);
	expect(tracks().main.elements.map(e => e.id)).toEqual([refA.elementId, refB.elementId]);
	expect(chosen).toEqual({ ...refA, maskId: "target", pointIds: f.pointIds });
	expect(chosenElements).toEqual([refA]);
	expect(readMask(refA.elementId, "target")?.params).toMatchObject({ path: [], closed: false });
	expect(readMask(refA.elementId, "other")?.params).toMatchObject({ path: expect.arrayContaining([{ id: "p1", x: -.2, y: -.2, inX: 0, inY: 0, outX: 0, outY: 0 }]), closed: true });
	expect((readMask(refB.elementId, "other")?.params as { path: unknown[] }).path).toHaveLength(4);
	expect(editor.command.depth()).toBe(depth + 1);
	editor.command.undo();
	expect(tracks()).toEqual(before);
	expect(editor.selection.getSelectedMaskPointSelection()?.pointIds).toEqual(f.pointIds);
});

test("stale mask or point refs and locked tracks do not widen to whole-timeline selection", () => {
	const { editor, refA, tracks } = fixture();
	for (const stale of [{ maskId: "gone", pointIds: ["p2"] }, { maskId: "target", pointIds: ["gone-point"] }]) {
		editor.selection.setSelectedElements({ elements: [refA] });
		editor.selection.setSelectedMaskPoints({ selection: { ...refA, ...stale } });
		const before = editor.selection.getSnapshot(), recorded = tracks(), depth = editor.command.depth();
		action.selectAllTimelineSelection(editor);
		expect(editor.selection.getSnapshot()).toEqual(before);
		expect(tracks()).toBe(recorded);
		expect(editor.command.depth()).toBe(depth);
	}
	locks.toggleTrackLock(editor, refA.trackId);
	editor.selection.setSelectedElements({ elements: [refA] });
	editor.selection.setSelectedMaskPoints({ selection: { ...refA, maskId: "target", pointIds: ["p2"] } });
	const before = editor.selection.getSnapshot(), depth = editor.command.depth();
	action.selectAllTimelineSelection(editor);
	expect(editor.selection.getSnapshot()).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
});

test("ordinary clip Select All and two-stage keyframe Select All remain unchanged", () => {
	const { editor, tracks, refA, refB } = fixture();
	editor.selection.setSelectedElements({ elements: [refA] });
	action.selectAllTimelineSelection(editor);
	expect(editor.selection.getSelectedElements()).toEqual([refA, refB]);
	editor.timeline.upsertKeyframes({ keyframes: [
		{ ...refA, propertyPath: "opacity", time: sec(0), value: 0.5 },
		{ ...refA, propertyPath: "opacity", time: sec(1), value: 1 },
		{ ...refA, propertyPath: "transform.rotate", time: sec(2), value: 30 },
	] });
	const keys = query.getElementKeyframes({ animations: tracks().main.elements[0].animations });
	const one = keys.find(k => k.propertyPath === "opacity")!;
	editor.selection.setSelectedElements({ elements: [refA] });
	editor.selection.setSelectedKeyframes({ keyframes: [{ ...refA, propertyPath: one.propertyPath, keyframeId: one.id }] });
	action.selectAllTimelineSelection(editor);
	expect(editor.selection.getSelectedKeyframes()).toHaveLength(2);
	action.selectAllTimelineSelection(editor);
	expect(editor.selection.getSelectedKeyframes()).toHaveLength(3);
	expect(editor.selection.getSelectedElements()).toEqual([refA]);
	expect(editor.selection.getActiveSelectionKind()).toBe("keyframes");
});
