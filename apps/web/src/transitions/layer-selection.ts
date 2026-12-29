// The transition of an adjustment layer picked on the timeline (a click on its chip on the layer): the inspector
// shows the same «Transition» panel a clicked cut opens (components/editor/panels/properties/index.tsx). The layer's
// own inspector has no Transition section (the owner, 27.11: «убери раздел транзишн в инспекторе когда выделяешь
// корректирующий слой»): the chip is the one way in, «Remove transition» is also in the layer's right-click menu.
// Like a clicked cut, the pick lets go of the clips; selecting any clip, clicking a cut or Esc lets go of the pick.
import { create } from "zustand";
import { toast } from "sonner";
import { t } from "@/i18n";
import { EditorCore } from "@/core";
import type { EffectElement, SceneTracks } from "@/timeline";
import { useSelectedCut } from "./commands";
import { findLayer, removeLayerTransition, type LayerRef } from "./layer-commands";

export const useSelectedLayerTransition = create<{
	layer: LayerRef | null;
	setLayer: (layer: LayerRef | null) => void;
}>((set, get) => {
	let stopWatching: (() => void) | undefined;
	return {
		layer: null,
		setLayer: (layer) => {
			stopWatching?.();
			stopWatching = undefined;
			if (layer) {
				const editor = EditorCore.getInstance();
				const snapshot = () => ({
					projectId: editor.project.getActiveOrNull()?.metadata.id ?? null,
					sessionRevision: editor.project.getSessionRevision(),
					sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null,
					activationRevision: editor.scenes.getActivationRevision(),
				});
				const owner = snapshot();
				const clearIfContextChanged = () => {
					const next = snapshot();
					// LayerRefs, like CutRefs, are timeline-local. Equal IDs in another scene are not the same pick.
					if (
						EditorCore.peekInstance() !== editor ||
						next.projectId !== owner.projectId ||
						next.sessionRevision !== owner.sessionRevision ||
						next.sceneId !== owner.sceneId ||
						// Restore can replace the active timeline without changing its saved IDs or session.
						next.activationRevision !== owner.activationRevision
					) get().setLayer(null);
				};
				const stopProject = editor.project.subscribe(clearIfContextChanged);
				const stopScenes = editor.scenes.subscribe(clearIfContextChanged);
				const stopSelection = editor.selection.subscribe(() => {
					if (editor.selection.getSelectedElements().length > 0) get().setLayer(null);
				});
				const stopCut = useSelectedCut.subscribe((state) => {
					if (state.cut) get().setLayer(null);
				});
				stopWatching = () => { stopProject(); stopScenes(); stopSelection(); stopCut(); };
			}
			set({ layer });
		},
	};
});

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


/** The inspector's keyboard Delete: read the live pick, never the layer from a previous React render.
 * Return true if the key belonged to a layer transition (also when its track is locked). */
export function deleteSelectedLayerTransition(): boolean {
	const editor = EditorCore.getInstance();
	if (editor.selection.getActiveSelectionKind() !== null) return false;
	const layer = useSelectedLayerTransition.getState().layer;
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!layer || !layerWithTransition(tracks, layer)) return false;
	if (tracks?.overlay.some((track) => track.id === layer.trackId && track.locked)) {
		toast.info(t("The track is locked: unlock it to edit its clips"), { id: "locked-track" });
		return true;
	}
	if (removeLayerTransition(layer) && editor.command.getLastCommitStatus() === "committed") {
		useSelectedLayerTransition.getState().setLayer(null);
	}
	return true;
}
