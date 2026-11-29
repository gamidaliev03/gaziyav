// under the editor's header row, as a native view the page cannot draw over. While it is open the editor's area is the
// window less the column, and nothing of the editor may reach into it — so every floating thing measures its room
// against this inset:
// - `--gz-chat-w` on <html>: the column's width in px (0 when closed) — dialogs and veils centre on and cover the rest;
// - `useChatInset()`: the same number for components (popovers, menus, tooltips keep that far from the right edge;
//   tool and workspace windows fit in the room left of it and fit again when it opens or closes).
// The shell sends the width (GaziyavShell/modules/agent-host.js → studio:chat-column); the editor page sets it here.
// (the namespace import: this module is reached from server code too — layout.tsx, route handlers through tooltip.tsx —
// where Next refuses a named import of a client hook; the hook itself runs only in the page)
import * as React from "react";

type Side = "top" | "right" | "bottom" | "left";
type Padding = number | Partial<Record<Side, number>>;

let inset = 0;
const subscribers = new Set<() => void>();

export function chatInset(): number {
	return inset;
}

export function setChatInset(px: number) {
	const next = Math.max(0, Math.round(px || 0));
	if (next === inset) return;
	inset = next;
	if (typeof document !== "undefined") document.documentElement.style.setProperty("--gz-chat-w", `${next}px`);
	for (const s of subscribers) s();
	// what fits itself to the window on «resize» (tool windows, the workspace, the layout) fits again now
	if (typeof window !== "undefined") window.dispatchEvent(new Event("resize"));
}

const subscribe = (f: () => void) => {
	subscribers.add(f);
	return () => subscribers.delete(f);
};

export function useChatInset(): number {
	return React.useSyncExternalStore(subscribe, chatInset, () => 0);
}

/** The width of the editor's own room: the window less the chat column. */
export function editorRoomWidth(): number {
	return typeof window === "undefined" ? 0 : Math.max(0, window.innerWidth - inset);
}

/** A floating thing's collision padding with the chat column added on the right (the caller's own padding kept). */
export function withChatPadding(padding: Padding | undefined, chat: number, fallback = 8): Padding {
	if (!chat) return padding ?? fallback;
	const p = padding ?? fallback;
	const all = typeof p === "number" ? { top: p, right: p, bottom: p, left: p } : { top: 0, right: 0, bottom: 0, left: 0, ...p };
	return { ...all, right: (all.right ?? 0) + chat };
}
