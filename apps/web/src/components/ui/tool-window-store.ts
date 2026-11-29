// Where each tool window (tool-window.tsx) stands, per window id, kept across launches.
import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface ToolRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

interface ToolWindowState {
	rects: Record<string, ToolRect>;
	maximised: Record<string, boolean>;
	setRect: (id: string, rect: ToolRect) => void;
	setMaximised: (id: string, maximised: boolean) => void;
}

export const useToolWindows = create<ToolWindowState>()(
	persist(
		(set, get) => ({
			rects: {},
			maximised: {},
			setRect: (id, rect) => set({ rects: { ...get().rects, [id]: rect } }),
			setMaximised: (id, maximised) => set({ maximised: { ...get().maximised, [id]: maximised } }),
		}),
		{ name: "gaziyav.toolwindow" },
	),
);

/** The app's own title bar (36 px, the Mac's window buttons centred in it): a tool window's title never goes under it. */
export const TITLE_BAR = 36;

/** The window kept inside the viewport, under the app's title bar (at least its title bar and `margin` px of it stay reachable). */
export function fitToolRect(rect: ToolRect, view: { w: number; h: number }, min: { w: number; h: number }, margin = 8): ToolRect {
	const top = TITLE_BAR + 4;
	const w = Math.min(Math.max(min.w, rect.w), Math.max(min.w, view.w - 2 * margin));
	const h = Math.min(Math.max(min.h, rect.h), Math.max(min.h, view.h - top - margin));
	const x = Math.min(Math.max(margin, rect.x), Math.max(margin, view.w - w - margin));
	const y = Math.min(Math.max(top, rect.y), Math.max(top, view.h - h - margin));
	return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}
