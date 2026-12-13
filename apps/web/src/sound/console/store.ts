// The Mixer window's own state: where it stands, whether it fills the timeline, which tab of the master is in front,
// which insert's panel is shown. Whether it is open is sound/ui-store.ts `mixerOpen` (the toolbar button and ⌘K
// already flip it). Nothing here is project data.
import { registerProjectClipboard } from "@/clipboard/project";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { MixInsert } from "@/timeline/types";

export interface ConsoleRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export type MasterTab = "loudness" | "spectrum" | "phase";

export const MIN_W = 520;
export const MIN_H = 360;

interface ConsoleState {
	rect: ConsoleRect | null;
	max: boolean;
	tab: MasterTab;
	panelOpen: boolean;
	/** The insert whose panel is shown. */
	selected: { strip: string; insert: string } | null;
	/** A chain copied from a strip (⌘C on a slot), pasted with ⌘V on another. */
	clipboard: MixInsert[] | null;
	setRect: (rect: ConsoleRect) => void;
	setMax: (max: boolean) => void;
	setTab: (tab: MasterTab) => void;
	setPanelOpen: (open: boolean) => void;
	select: (selected: { strip: string; insert: string } | null) => void;
	setClipboard: (chain: MixInsert[] | null) => void;
}

export const useConsole = create<ConsoleState>()(
	persist(
		(set) => ({
			rect: null,
			max: false,
			tab: "loudness",
			panelOpen: true,
			selected: null,
			clipboard: null,
			setRect: (rect) => set({ rect }),
			setMax: (max) => set({ max }),
			setTab: (tab) => set({ tab }),
			setPanelOpen: (panelOpen) => set({ panelOpen }),
			select: (selected) => set(selected ? { selected, panelOpen: true } : { selected }),
			setClipboard: (clipboard) => set({ clipboard }),
		}),
		{ name: "gaziyav.console", version: 1, partialize: (s) => ({ rect: s.rect, max: s.max, tab: s.tab, panelOpen: s.panelOpen }) },
	),
);

/** A rectangle kept inside the page (a smaller screen than the one it was left on). */
export function fitRect(rect: ConsoleRect | null, viewW: number, viewH: number): ConsoleRect {
	const w = Math.min(Math.max(MIN_W, rect?.w ?? Math.round(viewW * 0.72)), viewW - 16);
	const h = Math.min(Math.max(MIN_H, rect?.h ?? Math.round(viewH * 0.62)), viewH - 16);
	const x = Math.min(Math.max(8, rect?.x ?? Math.round((viewW - w) / 2)), Math.max(8, viewW - w - 8));
	const y = Math.min(Math.max(8, rect?.y ?? Math.round((viewH - h) / 2)), Math.max(8, viewH - h - 8));
	return { x, y, w, h };
}

registerProjectClipboard(() => {
	const { clipboard, selected } = useConsole.getState();
	if (clipboard || selected) useConsole.setState({ clipboard: null, selected: null });
});
