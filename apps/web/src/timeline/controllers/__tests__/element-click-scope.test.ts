import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementRef } from "@/timeline/types";

beforeAll(installOpenCutWasm);

async function fixture() {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { buildSelectionActions } = await import("@/timeline/hooks/element/use-element-selection");
	const { ElementInteractionController } = await import("../element-interaction-controller");
	const { freeformMaskDefinition } = await import("@/masks/freeform/definition");
	const { getElementKeyframes } = await import("@/animation/keyframe-query");
	const { mediaTime, TICKS_PER_SECOND } = await import("@/wasm");
	const time = (seconds: number) => mediaTime({ ticks: seconds * TICKS_PER_SECOND });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Selection scope", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "selection-scope", name: "Synthetic", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 120, height: 90 }, background: { type: "color", color: "#000000" } },
		version: 31,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const main = () => editor.scenes.getActiveScene().tracks.main;
	for (const [name, at] of [["A", 0], ["B", 4]] as const) {
		editor.timeline.insertElement({ element: buildElementFromMedia({ mediaId: "synthetic-" + name, mediaType: "image", name, duration: time(4), startTime: time(at) }), placement: { mode: "explicit", trackId: main().id } });
	}
	const [A, B] = main().elements.map(e => ({ trackId: main().id, elementId: e.id }));
	const path = ["a", "b", "c", "d"].map((id, i) => ({ id, x: i % 2 ? .2 : -.2, y: i < 2 ? -.2 : .2, inX: 0, inY: 0, outX: 0, outY: 0 }));
	const def = freeformMaskDefinition.buildDefault({} as never);
	const mask = { ...def, id: "test-mask", params: { ...def.params, closed: true, path } };
	editor.timeline.updateElements({ updates: [{ ...A, patch: { masks: [mask] } as never }] });
	editor.timeline.upsertKeyframes({ keyframes: [{ ...A, propertyPath: "opacity", time: time(1), value: 0.4 }] });
	const keyframe = getElementKeyframes({ animations: main().elements[0].animations })[0];
	editor.selection.setSelectedElements({ elements: [A], anchor: A });
	editor.command.clear();
	const selection = buildSelectionActions(editor);
	// The same selection methods as the real useElementInteraction adapter,
	// with a real EditorCore/SelectionManager and production click controller.
	const controller = new ElementInteractionController({ depsRef: { current: {
		viewport: { getZoomLevel: () => 1, getTracksScrollEl: () => null, getTracksContainerEl: () => null, getHeaderEl: () => null },
		input: { isShiftHeld: () => false },
		scene: { getTracks: () => editor.scenes.getActiveScene().tracks, getActiveFps: () => ({ numerator: 30, denominator: 1 }) },
		selection: {
			getSelected: selection.getSelectedElements,
			isSelected: selection.isElementSelected,
			groupOf: selection.groupOf,
			select: selection.selectElement,
			handleClick: selection.handleElementClick,
			clearSubselection: selection.clearSubselection,
		},
		playback: { getCurrentTime: () => editor.playback.getCurrentTime() },
		timeline: { moveElements: () => {} },
		snap: { isEnabled: () => false },
	} } });
	const click = (ref: ElementRef) => {
		const track = main();
		controller.onElementClick({ event: { metaKey: false, ctrlKey: false, shiftKey: false, stopPropagation() {} } as never,
			track, element: track.elements.find(e => e.id === ref.elementId)! });
	};
	const selectMask = () => editor.selection.setSelectedMaskPoints({ selection: { ...A, maskId: mask.id, pointIds: ["b"] } });
	const selectKey = () => editor.selection.setSelectedKeyframes({ keyframes: [{ ...A, propertyPath: keyframe.propertyPath, keyframeId: keyframe.id }] });
	return { editor, A, B, main, click, selectMask, selectKey };
}

test("a plain click on the same selected clip body exits mask point selection before Delete", async () => {
	const { editor, A, B, main, click, selectMask } = await fixture();
	const { deleteSelectionWithNotice } = await import("@/actions/delete-notice");
	selectMask();
	expect(editor.selection.getActiveSelectionKind()).toBe("mask-points");
	const before = main().elements, depth = editor.command.depth();
	click(A);
	const kind = editor.selection.getActiveSelectionKind();
	const selection = editor.selection.getSelectedElements(), anchor = editor.selection.getSelectionAnchor();
	expect(editor.command.depth()).toBe(depth);
	// The real ordinary Delete action should now remove the clip, not a vertex.
	deleteSelectionWithNotice(editor);
	expect({ kind, selection, anchor, remaining: main().elements.map(e => e.id), depth: editor.command.depth() }).toEqual({
		kind: "elements", selection: [A], anchor: A, remaining: [B.elementId], depth: depth + 1,
	});
	editor.command.undo();
	expect(main().elements).toEqual(before);
});

test("the same body click still exits keyframe selection and leaves the clip and anchor selected", async () => {
	const { editor, A, B, main, click, selectKey } = await fixture();
	const { deleteSelectionWithNotice } = await import("@/actions/delete-notice");
	selectKey();
	expect(editor.selection.getActiveSelectionKind()).toBe("keyframes");
	const before = main().elements;
	click(A);
	expect(editor.selection.getActiveSelectionKind()).toBe("elements");
	expect(editor.selection.getSelectedElements()).toEqual([A]);
	expect(editor.selection.getSelectionAnchor()).toEqual(A);
	deleteSelectionWithNotice(editor);
	expect(main().elements.map(e => e.id)).toEqual([B.elementId]);
	editor.command.undo();
	expect(main().elements).toEqual(before);
});

test("clicking a different clip clears point selection without mutation; clicking the same already selected body never deselects it", async () => {
	const { editor, A, B, main, click, selectMask } = await fixture();
	const before = main().elements, depth = editor.command.depth();
	selectMask();
	click(B);
	expect(editor.selection.getSelectedElements()).toEqual([B]);
	expect(editor.selection.getActiveSelectionKind()).toBe("elements");
	click(B);
	expect(editor.selection.getSelectedElements()).toEqual([B]);
	expect(editor.selection.getActiveSelectionKind()).toBe("elements");
	expect(editor.selection.getSelectedMaskPointSelection()).toBeNull();
	expect(main().elements).toEqual(before);
	expect(editor.command.depth()).toBe(depth);
	expect(A.elementId).not.toBe(B.elementId);
});
