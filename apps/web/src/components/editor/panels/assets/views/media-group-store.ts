"use client";

// Media's «Group by kind» switch (on from the start) and the kind groups folded by the user: remembered between
// launches (WISHES 110). Kept apart from assets-panel-store so the view and sort the panel already keeps stay as they are.
import { create } from "zustand";
import { persist } from "zustand/middleware";

interface MediaGroupState {
	groupByKind: boolean;
	/** Kinds whose group is folded ("video", "image", "audio", …). */
	folded: string[];
	setGroupByKind: (on: boolean) => void;
	toggleFolded: (kind: string) => void;
	unfold: (kind: string) => void;
}

export const useMediaGroupStore = create<MediaGroupState>()(
	persist(
		(set) => ({
			groupByKind: true,
			folded: [],
			setGroupByKind: (on) => set({ groupByKind: on }),
			toggleFolded: (kind) => set((state) => ({ folded: state.folded.includes(kind) ? state.folded.filter((k) => k !== kind) : [...state.folded, kind] })),
			unfold: (kind) => set((state) => state.folded.includes(kind) ? { folded: state.folded.filter((k) => k !== kind) } : state),
		}),
		{ name: "gaziyav.media-groups", version: 1 },
	),
);
