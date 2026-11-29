// The Rate stretch tool (R): while it is on, dragging a clip's edge changes its speed instead of trimming it. It is the
// fourth tool beside Select, Split and Trim: one of them at a time. The other three live in the timeline store; this one
// sits on top of Select (the pointer over the clips is Select's, only the edges mean something else), and goes off the
// moment another tool is taken. Not saved: the editor opens with Select.
import { create } from "zustand";

interface RateStretchTool {
	on: boolean;
	setOn: (on: boolean) => void;
}

export const useRateStretchTool = create<RateStretchTool>((set) => ({
	on: false,
	setOn: (on) => set((state) => (state.on === on ? state : { on })),
}));

/** Read outside React: by the edge press (hooks/use-timeline-resize.ts) and the trim pointer (trim/pointer.ts). */
export const rateStretchOn = (): boolean => useRateStretchTool.getState().on;
