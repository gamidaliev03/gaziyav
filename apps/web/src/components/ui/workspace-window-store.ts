// Where each workspace window (workspace-window.tsx: the grading and the mixer workspaces) stands, per id, kept across
// launches. A workspace that was never moved has no rectangle here and opens at nearly the whole app window.
import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface WorkspaceRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

interface WorkspaceWindowState {
	rects: Record<string, WorkspaceRect>;
	maximised: Record<string, boolean>;
	setRect: (id: string, rect: WorkspaceRect) => void;
	setMaximised: (id: string, maximised: boolean) => void;
}

export const useWorkspaceWindows = create<WorkspaceWindowState>()(
	persist(
		(set, get) => ({
			rects: {},
			maximised: {},
			setRect: (id, rect) => set({ rects: { ...get().rects, [id]: rect } }),
			setMaximised: (id, maximised) => set({ maximised: { ...get().maximised, [id]: maximised } }),
		}),
		{ name: "gaziyav.workspace", version: 1 },
	),
);

/** The room a workspace may use: the page below the app's own title bar. */
export interface WorkspaceRoom {
	w: number;
	h: number;
	/** The bottom of the app's title bar (the workspace never covers it). */
	top: number;
}

/** The margin left round a workspace that was never moved (the editor shows as a thin frame round it). */
export const WORKSPACE_MARGIN = 10;

/** Where a workspace opens the first time: the whole room less the margin. */
export function defaultWorkspaceRect(room: WorkspaceRoom): WorkspaceRect {
	const m = WORKSPACE_MARGIN;
	return { x: m, y: room.top + m, w: Math.max(0, room.w - 2 * m), h: Math.max(0, room.h - room.top - 2 * m) };
}

/** Maximised: the whole room, edge to edge, under the app's title bar. */
export function maximisedWorkspaceRect(room: WorkspaceRoom): WorkspaceRect {
	return { x: 0, y: room.top, w: room.w, h: Math.max(0, room.h - room.top) };
}

/**
 * The rectangle kept inside the room: never smaller than `min` (unless the room itself is smaller), never larger than
 * the room, its header never above the title bar or off the page.
 */
export function fitWorkspaceRect(rect: WorkspaceRect, room: WorkspaceRoom, min: { w: number; h: number }): WorkspaceRect {
	const roomH = Math.max(0, room.h - room.top);
	const w = Math.min(Math.max(min.w, rect.w), room.w);
	const h = Math.min(Math.max(min.h, rect.h), roomH);
	const x = Math.min(Math.max(0, rect.x), Math.max(0, room.w - w));
	const y = Math.min(Math.max(room.top, rect.y), Math.max(room.top, room.h - h));
	return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/**
 * How many of the header's tools fit in `room` px, the rest going to the «⋯» menu: tools keep their order and the
 * last ones fold first. `widths` are the tools' own widths, `gap` the space between two, `more` the «⋯» button's width.
 */
export function toolsThatFit(widths: readonly number[], room: number, gap: number, more: number): number {
	const total = (n: number) => widths.slice(0, n).reduce((a, w) => a + w, 0) + gap * Math.max(0, n - 1);
	if (total(widths.length) <= room) return widths.length;
	let n = widths.length - 1;
	while (n > 0 && total(n) + (n > 0 ? gap : 0) + more > room) n--;
	return n;
}
