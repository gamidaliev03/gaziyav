// Which AI tools are open in their own window (ai-windows.tsx draws them; the panel shows «Bring back» for them).
import { create } from "zustand";
import { useAssetsPanelStore } from "./assets-panel-store";

export interface AiWindows {
	/** The tools open in their own window, in the order they were opened. */
	open: string[];
	show: (key: string) => void;
	close: (key: string) => void;
}

export const useAiWindows = create<AiWindows>((set, get) => ({
	open: [],
	show: (key) => !get().open.includes(key) && set({ open: [...get().open, key] }),
	close: (key) => set({ open: get().open.filter((k) => k !== key) }),
}));

/** Opens the AI tool in its window (the left panel keeps its place on the shelf, showing «Bring back»). */
export function openAiWindow(key: string) {
	useAiWindows.getState().show(key);
	useAssetsPanelStore.getState().setSection("avatar", key);
}
