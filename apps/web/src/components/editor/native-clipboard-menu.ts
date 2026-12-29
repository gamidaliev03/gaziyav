import { invokeAction } from "@/actions";
import { routeMediaDeleteAction } from "./panels/assets/source/source-store";

/** Native Edit menu commands. False lets the shell perform the focused native text operation. */
export function dispatchNativeClipboardMenu({
	command, typing, overlayOpen, textSelected,
}: {
	command: "copy" | "cut" | "selectAll";
	typing: boolean;
	overlayOpen: boolean;
	textSelected: boolean;
}): boolean {
	if (typing || overlayOpen || textSelected) return false;
	// Floating non-modal tools don't appear in isKeyboardOverlayOpen(). Like the
	// keyboard and native clipboard-event routes, keep their Edit commands out
	// of the retained Timeline selection.
	const active = document.activeElement;
	if (active instanceof HTMLElement && active.closest("[data-tool-window]")) return false;
	// The Mac shell's Edit → Cut does not pass through the keyboard listener.
	// Use its same Media ownership rule instead of cutting a retained Timeline selection.
	if (command === "cut" && routeMediaDeleteAction("cut-selected")) return true;
	invokeAction(command === "copy" ? "copy-selected" : command === "cut" ? "cut-selected" : "select-all");
	return true;
}
