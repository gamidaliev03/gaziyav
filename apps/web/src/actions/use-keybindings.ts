import { useEffect } from "react";
import { invokeAction } from "@/actions";
import { useEditor } from "@/editor/use-editor";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { isTypableDOMElement } from "@/utils/browser";
import { toolSpace } from "@/generate/space";
import type { TActionWithOptionalArgs } from "@/actions";
import { FIELD_SAFE_ACTIONS, nativeSelectOwnsKey, NAV_KEYS, OWN_ARROW_ROLES } from "@/actions/keybinding-scope";
import { routeMediaDeleteAction, isSourceActive, routeSourceAction, skimActive } from "@/components/editor/panels/assets/source/source-store";
import { shuttleStopKey } from "@/actions/shuttle";
import {

	handleDialogEnter,
	handleTileKey,
	installTilePointerTracking,
	isKeyboardOverlayOpen,
	isModalOverlayOpen,
	isTextEntryElement,
	leaveTiles,
	isFocusFromTab,
	isWrappedTabContainerElement,
	noteFocusInput,
	spacePressesFocused,
	tabStaysInPanelControls,
} from "@/keyboard/navigation";

/** Timeline edits a floating window's own keys must never reach (its fields and slots handle ⌫, ⌘C / ⌘V, ⌘A). */
const WINDOW_OWNED: ReadonlySet<string> = new Set(["delete-selected", "ripple-delete", "cut-selected", "copy-selected", "paste-copied", "paste-over", "select-all", "duplicate-selected", "delete-keyframes-parameter", "delete-keyframes-clip"]);

/** True when a keydown corresponds to the platform's native Cmd/Ctrl+V paste shortcut (EDIT-19). */
export function isNativePasteKeyEvent(
	ev: Pick<KeyboardEvent, "code" | "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): boolean {
	if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.shiftKey) return false;
	return ev.code === "KeyV" || (ev.key ?? "").toLowerCase() === "v";
}

/** True when a keydown corresponds to the platform's native Cmd/Ctrl+C or Cmd/Ctrl+X shortcut (EDIT-19). */
export function isNativeCopyOrCutKeyEvent(
	ev: Pick<KeyboardEvent, "code" | "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
	kind: "copy" | "cut",
): boolean {
	if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.shiftKey) return false;
	const expectedCode = kind === "copy" ? "KeyC" : "KeyX";
	const expectedKey = kind === "copy" ? "c" : "x";
	return ev.code === expectedCode || (ev.key ?? "").toLowerCase() === expectedKey;
}

function hasActiveNonEmptyTextSelection(): boolean {
	if (typeof window === "undefined" || typeof window.getSelection !== "function") return false;
	return (window.getSelection()?.toString() ?? "").length > 0;
}

/** Actions that keep firing while the key is held (others run once per press). */
const REPEATABLE_ACTIONS: ReadonlySet<TActionWithOptionalArgs> = new Set([
	"frame-step-forward",
	"frame-step-backward",
	"frame-step-forward-large",
	"frame-step-backward-large",
	"previous-edit",
	"next-edit",
	"nudge-left",
	"nudge-right",
	"nudge-left-large",
	"nudge-right-large",
	"undo",
	"redo",
	"timeline-zoom-in",
	"timeline-zoom-out",
	"seek-forward",
	"seek-backward",
	"jump-forward",
	"jump-backward",
	"previous-keyframe",
	"next-keyframe",
	"previous-marker",
	"next-marker",
	"volume-up",
	"volume-down",
	"player-zoom-in",
	"player-zoom-out",
	// the trim model: a clip slipped frame by frame while the key is held
	"slip-left",
	"slip-right",
	"slip-left-large",
	"slip-right-large",
]);

/**
 * Global hotkeys: one capture listener for the whole editor, matched by physical key.
 * They work whatever panel has focus, except while typing in a text field and while a
 * dialog, popover or menu owns the keyboard. Asset tiles and dialogs get Enter/arrows first.
 */
export function useKeybindingsListener() {
	const editor = useEditor();
	const { keybindings, getKeybindingString, isLoadingProject, isRecording } =
		useKeybindingsStore();

	useEffect(() => {
		const eventOptions: AddEventListenerOptions = { capture: true };
		// Keys we handled on keydown: their keyup must not click a focused button (Space/Enter).
		const handledCodes = new Set<string>();

		const handleKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === "Tab") noteFocusInput({ byTab: true });
			const normalizedKey = (ev.key ?? "").toLowerCase();

			if (isLoadingProject || isRecording || ev.isComposing) return;
			if (nativeSelectOwnsKey({ element: document.activeElement, event: ev })) return;
			if ((ev.key === "Enter" || ev.key === " ") && document.activeElement?.matches("[data-timeline-track-select]")) return;
			// K held: J / L step a frame (shuttle.ts).
			const pressed = getKeybindingString(ev);
			if (pressed && keybindings.get(pressed) === "shuttle-stop" && !isTextEntryElement(document.activeElement)) shuttleStopKey.press(ev.code);
			if (handleDialogEnter(ev)) return;

			// Source preview: with a media item loaded and the focus in the Media panel, the transport
			// and marking keys (Space, J K L, I O, ← →, Home / End) act on the source, not the timeline.
			const sourceBinding = getKeybindingString(ev);
			const sourceAction = sourceBinding ? keybindings.get(sourceBinding) : undefined;
			if (
				sourceAction &&
				!isTextEntryElement(document.activeElement) &&
				!isModalOverlayOpen() &&
				// CapCut: while a media item is open in the player, ← / → step its frames even with a tile focused
				// (a click on a tile opens it there), so I and O mark where the user stepped to.
				// (and I / O with the pointer over a tile's hover line mark that item there, wherever the focus is)
				(isSourceActive() || ((sourceAction === "mark-in" || sourceAction === "mark-out") && skimActive()))
			) {
				const handled = ev.repeat && sourceAction === "toggle-play" ? true : routeSourceAction(sourceAction);
				if (handled) {
					ev.preventDefault();
					ev.stopPropagation();
					handledCodes.add(ev.code);
					return;
				}
			}

			// Play / pause (Space by default, or whatever chord is currently bound to toggle-play) is the transport key:
			// it works whatever was clicked last — a tile, a button, a checkbox, a popover — except while typing in a text
			// field or when a modal dialog / open menu has the keyboard. It also takes the focus off the left-panel tiles.
			const playBinding = getKeybindingString(ev);
			if (playBinding && keybindings.get(playBinding) === "toggle-play") {
				const isSpace = playBinding === "space";
				if (
					isTextEntryElement(document.activeElement) ||
					isModalOverlayOpen() ||
					(isSpace && spacePressesFocused({ element: document.activeElement, reachedWithTab: isFocusFromTab() }))
				) {
					return;
				}
				// inside an AI tool, Space plays the take chosen there (generate/space.ts), not the timeline
				if (isSpace && !ev.repeat && toolSpace()) {
					ev.preventDefault();
					ev.stopPropagation();
					handledCodes.add(ev.code);
					return;
				}
				ev.preventDefault();
				ev.stopPropagation();
				handledCodes.add(ev.code);
				leaveTiles();
				if (ev.repeat) return;
				invokeAction("toggle-play", undefined, "keypress");
				return;
			}

			// Canvas shares the project's Save command, even while its full-screen dialog owns editing keys.
			const savingCanvas = sourceAction === "save-project" && document.querySelector('[data-node-canvas-root][data-state="open"]');
			if (!savingCanvas && isKeyboardOverlayOpen()) return;
			if (handleTileKey(ev)) {
				handledCodes.add(ev.code);
				return;
			}

			const binding = getKeybindingString(ev);
			const activeElement = document.activeElement;
			const isTextInput =
				activeElement instanceof HTMLElement &&
				isTypableDOMElement({ element: activeElement });
			const boundAction = binding ? keybindings.get(binding) : undefined;

			if (normalizedKey === "escape" && isTextInput) {
				// Fields that undo their own typing on Esc (the Properties panel) see the key first; the blur follows.
				if (activeElement.closest("[data-handles-escape]")) {
					setTimeout(() => {
						if (document.activeElement === activeElement) activeElement.blur();
					}, 0);
					return;
				}
				activeElement.blur();
				return;
			}

			// Esc inside a floating tool window (grading, mixer…) is the window's own «close»: it must not also clear the
			// timeline's selection (this listener runs first, in capture) — 1.0.74, the grading window reopened on nothing
			if (normalizedKey === "escape" && activeElement instanceof HTMLElement && activeElement.closest("[data-tool-window]")) return;
			// Tab / ⇧Tab inside a floating tool window (or fullscreen Source Monitor) stays and wraps inside it —
			// even from text inputs or when Tab is rebound — so focus never escapes onto occluded editor panels behind it.
			if (
				ev.key === "Tab" &&
				!ev.ctrlKey &&
				!ev.metaKey &&
				!ev.altKey &&
				isWrappedTabContainerElement(activeElement) &&
				tabStaysInPanelControls(ev)
			) {
				return;
			}
			if (!binding) return;
			if (!boundAction) return;
			// keys pressed inside a floating window (the mixer, grading, an AI tool) are the window's own: the timeline's
			// edits stay out — ⌫ on a mixer insert slot also deleted the selected clip, and its strip with it (layout 28.11)
			if (WINDOW_OWNED.has(boundAction) && activeElement instanceof HTMLElement && activeElement.closest("[data-tool-window]")) return;

			if ((boundAction === "focus-next-panel" || boundAction === "focus-previous-panel") && tabStaysInPanelControls(ev)) return;
			if (isTextInput && !FIELD_SAFE_ACTIONS.has(boundAction)) return;
			const role = activeElement instanceof HTMLElement ? activeElement.getAttribute("role") : null;
			if (role && OWN_ARROW_ROLES.has(role) && NAV_KEYS.has(ev.key)) return;
			if (ev.repeat && !REPEATABLE_ACTIONS.has(boundAction)) {
				ev.preventDefault();
				return;
			}
			// Native selected text owns its Cut even inside Media. Otherwise an unsupported Media Cut
			// is consumed too: never remove a different Timeline selection or replace its clipboard.
			if (boundAction === "cut-selected" && isNativeCopyOrCutKeyEvent(ev, "cut") && hasActiveNonEmptyTextSelection()) return;
			// ⌫ / Delete in Media: both the ordinary and ripple-delete keymap bindings belong to Media.
			if (routeMediaDeleteAction(boundAction)) {
				ev.preventDefault();
				handledCodes.add(ev.code);
				return;
			}
			if (boundAction === "copy-selected" && isNativeCopyOrCutKeyEvent(ev, "copy")) {
				if (hasActiveNonEmptyTextSelection()) return;
				// Unsupported mask-point Copy must not stamp the previous internal marker.
				if (editor.selection.getActiveSelectionKind() === "mask-points") {
					ev.preventDefault();
					handledCodes.add(ev.code);
				}
				// Invoke internal copy immediately; for supported picks leave the native `copy` event un-prevented so
				// `use-paste-media.ts` can stamp the internal clipboard marker onto DataTransfer synchronously (EDIT-19).
				invokeAction("copy-selected", undefined, "keypress");
				return;
			}
			if (boundAction === "cut-selected" && isNativeCopyOrCutKeyEvent(ev, "cut")) {
				// Mask points have no clipboard representation. The action guard explains
				// the refusal; also prevent a native cut event from stamping an old marker.
				if (editor.selection.getActiveSelectionKind() === "mask-points") {
					ev.preventDefault();
					handledCodes.add(ev.code);
				}
				invokeAction("cut-selected", undefined, "keypress");
				return;
			}
			if (boundAction === "paste-copied") {
				// For native Cmd/Ctrl+V, let the browser dispatch the native `paste` ClipboardEvent so
				// the single routed paste handler in `use-paste-media.ts` can inspect external files/links/markers
				// before falling back to internal timeline clips (EDIT-19).
				if (isNativePasteKeyEvent(ev)) {
					return;
				}
				if (!editor.clipboard.hasEntry()) return;
				ev.preventDefault();
				invokeAction("paste-copied", undefined, "keypress");
				return;
			}

			ev.preventDefault();
			handledCodes.add(ev.code);

			switch (boundAction) {
				case "seek-forward":
					invokeAction("seek-forward", { seconds: 1 }, "keypress");
					break;
				case "seek-backward":
					invokeAction("seek-backward", { seconds: 1 }, "keypress");
					break;
				case "jump-forward":
					invokeAction("jump-forward", { seconds: 5 }, "keypress");
					break;
				case "jump-backward":
					invokeAction("jump-backward", { seconds: 5 }, "keypress");
					break;
				default:
					invokeAction(boundAction, undefined, "keypress");
			}
		};

		const handleKeyUp = (ev: KeyboardEvent) => {
			shuttleStopKey.release(ev.code);
			if (!handledCodes.delete(ev.code)) return;
			// The key's release must not "click" the focused button (Space / Enter) either.
			ev.preventDefault();
			ev.stopPropagation();
		};

		document.addEventListener("keydown", handleKeyDown, eventOptions);
		document.addEventListener("keyup", handleKeyUp, eventOptions);
		// A K let go while the window was in the background sends no keyup here.
		window.addEventListener("blur", shuttleStopKey.reset);
		const stopTileTracking = installTilePointerTracking();

		return () => {
			document.removeEventListener("keydown", handleKeyDown, eventOptions);
			document.removeEventListener("keyup", handleKeyUp, eventOptions);
			window.removeEventListener("blur", shuttleStopKey.reset);
			stopTileTracking();
		};
	}, [keybindings, getKeybindingString, isLoadingProject, isRecording, editor]);
}
