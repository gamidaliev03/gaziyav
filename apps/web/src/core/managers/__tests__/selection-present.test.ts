import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import { clickSelection } from "@/timeline/selection-click";
import { adjacentClip } from "@/timeline/selection-step";
import type { SceneTracks } from "@/timeline/types";
import { SelectionManager } from "../selection-manager";

const tracks = (main: string[], overlay: string[] = []) =>
	({
		main: { id: "main", elements: main.map((id, startTime) => ({ id, startTime })) },
		overlay: [{ id: "o1", elements: overlay.map((id) => ({ id })) }],
		audio: [],
	}) as unknown as SceneTracks;

// ⌘Z of a compound clip, another timeline shown: the selection stayed on clips that weren't there (the inspector
// showed nothing, ⌫ did nothing).
describe("the selection keeps to clips that are there", () => {
	test("a gone clip drops, a clip now on another track is followed there, the rest stays", () => {
		const selection = new SelectionManager({} as EditorCore);
		const anchor = { trackId: "o1", elementId: "C" };
		selection.setSelectedElements({ elements: [{ trackId: "main", elementId: "A" }, { trackId: "main", elementId: "B" }, anchor], anchor });
		selection.keepPresent({ tracks: tracks(["A", "C"]) });
		expect(selection.getSelectedElements()).toEqual([{ trackId: "main", elementId: "A" }, { trackId: "main", elementId: "C" }]);
		expect(selection.getSelectionAnchor()).toEqual({ trackId: "main", elementId: "C" });
		selection.keepPresent({ tracks: tracks(["A"]) });
		expect(selection.getSelectionAnchor()).toBeNull();
	});

	test("Undo and Redo keep the start of a range for ⌘→ and Shift-click", () => {
		const selection = new SelectionManager({} as EditorCore);
		const scene = tracks(["A", "B", "C", "D"]);
		const [a, b, c, d] = scene.main.elements.map(({ id }) => ({ trackId: "main", elementId: id }));
		const keys = { range: true, toggle: false };
		selection.setSelectedElements(clickSelection({ tracks: scene, current: [a], anchor: a, target: c, keys }));
		const snapshot = selection.getSnapshot();
		selection.setSelectedElements({ elements: [d], anchor: d });
		selection.restoreSnapshot({ snapshot });
		selection.keepPresent({ tracks: scene });

		const current = selection.getSelectedElements();
		const anchor = selection.getSelectionAnchor();
		expect(current).toEqual([a, b, c]);
		// With the playhead on D, ⌘→ still steps from A. Losing the anchor would select D for Delete.
		const from = anchor ?? current.at(-1) ?? null;
		expect(adjacentClip({ tracks: scene, from, playhead: 3, half: 0, direction: 1 })?.ref).toEqual(b);
		expect(clickSelection({ tracks: scene, current, anchor, target: b, keys }).elements).toEqual([a, b]);
	});

	test("toggling off the last clip leaves no anchor to override the playhead", () => {
		const selection = new SelectionManager({} as EditorCore);
		const a = { trackId: "main", elementId: "A" };
		selection.setSelectedElements(clickSelection({
			tracks: tracks(["A", "B"]), current: [a], anchor: a, target: a, keys: { range: false, toggle: true },
		}));
		expect(selection.getSelectedElements()).toEqual([]);
		expect(selection.getSelectionAnchor()).toBeNull();
	});

	test("nothing to drop: no change, nobody told", () => {
		const selection = new SelectionManager({} as EditorCore);
		selection.setSelectedElements({ elements: [{ trackId: "main", elementId: "A" }] });
		const before = selection.getSelectedElements();
		let told = 0;
		selection.subscribe(() => told++);
		selection.keepPresent({ tracks: tracks(["A"]) });
		expect(selection.getSelectedElements()).toBe(before);
		expect(told).toBe(0);
	});
});
