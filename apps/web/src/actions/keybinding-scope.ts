import type { TActionWithOptionalArgs } from "./types";

export const NAV_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** A native select has no explicit ARIA role. Let it handle navigation and typeahead before editor shortcuts. */
export function nativeSelectOwnsKey({
	element,
	event,
}: {
	element: Pick<Element, "tagName"> | null;
	event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">;
}): boolean {
	if (element?.tagName !== "SELECT") return false;
	return NAV_KEYS.has(event.key) || (event.key !== "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey);
}

/** Focused controls that keep their own arrow / Home / End / Page keys (sliders, tabs, radios, lists…). */
export const OWN_ARROW_ROLES: ReadonlySet<string> = new Set(["slider", "spinbutton", "radio", "tab", "option", "menuitem", "listbox", "tree", "grid", "combobox"]);

/**
 * ⌘ commands that also work while typing in a field (Premiere / FCP do the same): they never edit text, so the field
 * loses nothing. ⌘Z, ⌘A, ⌘C/⌘V/⌘X and plain keys stay the field's.
 */
export const FIELD_SAFE_ACTIONS: ReadonlySet<TActionWithOptionalArgs> = new Set([
	"save-project",
	"export-project",
	"show-shortcuts",
	"new-project",
	"import-media",
	"show-projects",
]);
