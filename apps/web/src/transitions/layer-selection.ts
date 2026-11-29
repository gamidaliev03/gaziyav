// The transition of an adjustment layer picked on the timeline (a click on its chip on the layer): the inspector
// shows the same «Transition» panel a clicked cut opens (components/editor/panels/properties/index.tsx). The layer's
// own inspector has no Transition section (the owner, 27.11: «убери раздел транзишн в инспекторе когда выделяешь
// корректирующий слой»): the chip is the one way in, «Remove transition» is also in the layer's right-click menu.
// Like a clicked cut, the pick lets go of the clips; selecting any clip, clicking a cut or Esc lets go of the pick.
import { create } from "zustand";
import { EditorCore } from "@/core";
import type { EffectElement, SceneTracks } from "@/timeline";
import { useSelectedCut } from "./commands";
import { findLayer, type LayerRef } from "./layer-commands";

export const useSelectedLayerTransition = create<{
	layer: LayerRef | null;
	setLayer: (layer: LayerRef | null) => void;
}>((set) => ({
	layer: null,
	setLayer: (layer) => {
		if (layer) watchOtherSelections();
		set({ layer });
	},
}));

let watching = false;
function watchOtherSelections() {
	if (watching) return;
	watching = true;
	const selection = EditorCore.getInstance().selection;
	// a clip picked: the transition lets go (as a clicked cut does)
	selection.subscribe(() => {
		if (useSelectedLayerTransition.getState().layer && selection.getSelectedElements().length > 0) useSelectedLayerTransition.setState({ layer: null });
	});
	// a cut clicked: one transition at a time in the panel
	useSelectedCut.subscribe((state) => {
		if (state.cut && useSelectedLayerTransition.getState().layer) useSelectedLayerTransition.setState({ layer: null });
	});
}

/** The layer `ref` points at while it carries a transition, else null (the layer or its transition is gone). */
export function layerWithTransition(tracks: SceneTracks | null | undefined, ref: LayerRef | null): EffectElement | null {
	if (!tracks || !ref) return null;
	const layer = findLayer(tracks, ref);
	return layer?.transition ? layer : null;
}

/** The overlay track an effect element sits on (the chip knows its element, not its track). */
export function layerRefOf(tracks: SceneTracks | null | undefined, elementId: string): LayerRef | null {
	const track = tracks?.overlay.find((t) => t.type === "effect" && t.elements.some((e) => e.id === elementId));
	return track ? { trackId: track.id, elementId } : null;
}

/**
 * A click on the layer's transition chip: the clips and a clicked cut let go, the inspector shows this transition.
 * False when the layer carries no transition.
 */
export function selectLayerTransition(elementId: string): boolean {
	const editor = EditorCore.getInstance();
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	const ref = layerRefOf(tracks, elementId);
	if (!layerWithTransition(tracks, ref)) return false;
	editor.selection.clearSelection();
	if (useSelectedCut.getState().cut) useSelectedCut.getState().setCut(null);
	useSelectedLayerTransition.getState().setLayer(ref);
	// a compact window shows Media or the inspector in one side column: the inspector comes forward
	if (typeof window !== "undefined") window.dispatchEvent(new Event("gz-reveal-inspector"));
	return true;
}
