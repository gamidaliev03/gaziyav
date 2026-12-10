// Where each tool window (tool-window.tsx) stands, per window id, kept across launches.
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { scopedStorageKey } from "@/demo/flag";

export interface ToolRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type ToolResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface ToolWindowState {
	rects: Record<string, ToolRect>;
	maximised: Record<string, boolean>;
	setRect: (id: string, rect: ToolRect) => void;
	setMaximised: (id: string, maximised: boolean) => void;
}

export const TOOL_WINDOW_STORAGE_KEY = scopedStorageKey("gaziyav.toolwindow");

export const useToolWindows = create<ToolWindowState>()(
	persist(
		(set, get) => ({
			rects: {},
			maximised: {},
			setRect: (id, rect) => set({ rects: { ...get().rects, [id]: rect } }),
			setMaximised: (id, maximised) => set({ maximised: { ...get().maximised, [id]: maximised } }),
		}),
		{ name: TOOL_WINDOW_STORAGE_KEY },
	),
);

/** The app's own title bar (36 px, the Mac's window buttons centred in it): a tool window's title never goes under it. */
export const TITLE_BAR = 36;

/** The window kept inside the viewport, under the app's title bar (at least its title bar and `margin` px of it stay reachable). */
export function fitToolRect(rect: ToolRect, view: { w: number; h: number }, min: { w: number; h: number }, margin = 8): ToolRect {
	const top = TITLE_BAR + 4;
	const safeViewW = Number.isFinite(view.w) ? Math.max(1, view.w) : Math.max(min.w, 640);
	const safeViewH = Number.isFinite(view.h) ? Math.max(top + 1, view.h) : Math.max(min.h + top, 480);
	const maxW = Math.max(1, safeViewW - 2 * margin);
	const maxH = Math.max(1, safeViewH - top - margin);
	const rawW = Number.isFinite(rect.w) ? rect.w : min.w;
	const rawH = Number.isFinite(rect.h) ? rect.h : min.h;
	const rawX = Number.isFinite(rect.x) ? rect.x : margin;
	const rawY = Number.isFinite(rect.y) ? rect.y : top;
	const w = Math.min(Math.max(min.w, rawW), maxW);
	const h = Math.min(Math.max(min.h, rawH), maxH);
	const x = Math.min(Math.max(margin, rawX), Math.max(margin, safeViewW - w - margin));
	const y = Math.min(Math.max(top, rawY), Math.max(top, safeViewH - h - margin));
	return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** Computes the clamped next rectangle for a single drag/resize delta from `startRect`. */
export function computeDragRect({
	startRect,
	edge,
	dx,
	dy,
	view,
	minSize,
}: {
	startRect: ToolRect;
	edge: ToolResizeEdge | "move";
	dx: number;
	dy: number;
	view: { w: number; h: number };
	minSize: { w: number; h: number };
}): ToolRect {
	const r = { ...startRect };
	if (edge === "move") {
		r.x += dx;
		r.y += dy;
	} else {
		if (edge.includes("e")) r.w = Math.max(minSize.w, startRect.w + dx);
		if (edge.includes("s")) r.h = Math.max(minSize.h, startRect.h + dy);
		if (edge.includes("w")) {
			r.w = Math.max(minSize.w, startRect.w - dx);
			r.x = startRect.x + startRect.w - r.w;
		}
		if (edge.includes("n")) {
			r.h = Math.max(minSize.h, startRect.h - dy);
			r.y = startRect.y + startRect.h - r.h;
		}
	}
	return fitToolRect(r, view, minSize);
}
