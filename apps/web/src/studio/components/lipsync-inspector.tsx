// Lipsync is a generator, not a setting of a clip (the owner, 27.11: «убрать липсинк из ии инспектора — липсинк это
// генератор, а не ии настройка»): it has NO section, tab or row in the inspector. Its window is the left panel's AI →
// Lipsync. Every way to it for a clip — the key ⌥L, the clip's right-click menu, ⌘K, a price above the limit on the
// clip's own button — is one function, `openLipsync`, and ends the same: the clip selected and chosen as the lipsync
// clip, the window open on it, the caret in the words field.
// (The file keeps its name: the menu item, the clip's button and the plug-in list import it.)
import { bindAction } from "@/actions/registry";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { EditorCore } from "@/core";
import { usePanelStore } from "@/editor/panel-store";
import { currentClip } from "@/studio/client/editor-bridge";
import { draftKey, useStudioStore } from "@/studio/client/studio-store";
import { selectedPhoto } from "./photo-avatar";

/** The left panel's AI tab and its Lipsync place (components/editor/panels/assets/capcut-tabs.tsx AI_TOOLS). */
export const LIPSYNC_PLACE = { tab: "avatar", section: "photo" } as const;

/** The words field of the lipsync window, once it is on screen. */
const wordsField = () => [...document.querySelectorAll<HTMLTextAreaElement>("[data-lipsync-text]")].find((n) => !n.closest("[data-inspector]") && n.getBoundingClientRect().height > 0) ?? null;

/**
 * Lipsync for a clip from anywhere: the clip (the given one, else the selected or chosen video) becomes the selection and
 * the lipsync clip, the lipsync window opens in the left panel (in a compact window the panel comes forward) and the caret
 * goes into the words field (a clip whose sound is a file or the audio under it gets the words field back only when it has
 * no voice yet). Without any video clip the window still opens (a generator opens without a selection) and shows its
 * empty clip row. False: no project.
 */
export function openLipsync(ref?: { trackId: string; elementId: string }): boolean {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return false;
	let target = ref;
	if (!target && !selectedPhoto(editor)) {
		const clip = currentClip(editor);
		if (clip) target = { trackId: clip.trackId, elementId: clip.elementId };
	}
	if (target) {
		editor.selection.setSelectedElements({ elements: [target] });
		const store = useStudioStore.getState();
		store.pin(projectId, target.elementId);
		const key = draftKey(projectId, target.elementId);
		const draft = store.draft(key);
		const patch: Record<string, unknown> = {};
		if (draft.source !== "clip") patch.source = "clip";
		if ((draft.voice === "timeline" || draft.voice === "file") && !draft.speech) patch.voice = "";
		if (Object.keys(patch).length) store.patch(key, patch);
	}
	// its window: the left panel's AI → Lipsync; a compact window shows Media or the inspector in one column — Media's
	// side comes forward (the store's own tab change does it only when the tab changes)
	useAssetsPanelStore.getState().openSection(LIPSYNC_PLACE.tab, LIPSYNC_PLACE.section);
	usePanelStore.getState().setCompactSide("media", true);
	if (typeof window === "undefined" || !target) return true;
	// the window mounts a frame or two later: then the caret, at the end of what is typed
	const started = performance.now();
	const focus = () => {
		const field = wordsField();
		if (!field) {
			if (performance.now() - started < 2000) requestAnimationFrame(focus);
			return;
		}
		field.scrollIntoView({ block: "nearest" });
		field.focus({ preventScroll: true });
		field.setSelectionRange(field.value.length, field.value.length);
		// a closing dialog (⌘K, the menu) hands the focus back where it was a moment later: the caret comes back here
		window.setTimeout(() => {
			if (document.activeElement !== field && field.isConnected) {
				field.focus({ preventScroll: true });
				field.setSelectionRange(field.value.length, field.value.length);
			}
		}, 250);
	};
	requestAnimationFrame(focus);
	return true;
}

// ⌥L (actions/definitions.ts «lipsync-open») and ⌘K's «Lipsync» run it.
bindAction("lipsync-open", () => {
	openLipsync();
});
