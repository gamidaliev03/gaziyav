// Which AI tools are open in their own window (ai-windows.tsx draws them; the panel shows «Bring back» for them).
import { createContext } from "react";
import { create } from "zustand";
import { useToolWindows } from "@/components/ui/tool-window-store";
import { useAssetsPanelStore } from "./assets-panel-store";

export const AiWindowKey = createContext<string | null>(null);

export interface AiWindows {
	/** The tools open in their own window, in the order they were opened. */
	open: string[];
	show: (key: string) => void;
	close: (key: string) => void;
}

export const useAiWindows = create<AiWindows>((set, get) => ({
	open: [],
	show: (key) => {
		const open = get().open;
		if (open.at(-1) !== key) set({ open: [...open.filter((tool) => tool !== key), key] });
	},
	close: (key) => set({ open: get().open.filter((k) => k !== key) }),
}));

/** Opens the AI tool in its window (the left panel keeps its place on the shelf, showing «Bring back»). */
export function openAiWindow(key: string) {
	useAiWindows.getState().show(key);
	useAssetsPanelStore.getState().setSection("avatar", key);
}

/** Bring the next tool to the same window position, preserving the previous tool's form. */
export function switchAiWindow(from: string, to: string): void {
	if (from !== to) {
		const windows = useToolWindows.getState();
		const origin = `ai:${from}`;
		const target = `ai:${to}`;
		const sourceWindow = document.querySelector<HTMLElement>(`[data-tool-window="${CSS.escape(origin)}"]`);
		sourceWindow?.querySelectorAll<HTMLMediaElement>("video, audio").forEach((media) => media.pause());
		const max = windows.maximised[origin] ?? false;
		windows.setMaximised(target, max);
		if (!max) {
			const data = sourceWindow?.dataset.toolWindowRect;
			const [x, y, w, h] = data?.split(",").map(Number) ?? [];
			if ([x, y, w, h].every(Number.isFinite)) windows.setRect(target, { x, y, w, h });
		}
	}
	openAiWindow(to);
}
