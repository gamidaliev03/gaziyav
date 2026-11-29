// The grading window's own state: open or not, which row of the node strip is selected, which palette is in front.
// Nothing here is project data (the grade lives in the clip's effects). Where the workspace stands is the workspace
// window's (components/ui/workspace-window-store.ts, id "grading"); how wide its scopes column is, is kept here.
import { create } from "zustand";
import { persist } from "zustand/middleware";

// (stages 3–5 add the hue curves, the qualifier and the windows)
export type GradePalette = "curves" | "hue" | "qualifier" | "windows" | "lut";
/**
 * The selected row: "colour" is the Color effect («Clip adjust» / «Layer adjust»), else a node's id; "auto" (the start)
 * is the target's first node — shown even before it exists, made by the first change (edit.ts activeGradeRow).
 */
export type GradeRow = "colour" | string;

interface GradingState {
	open: boolean;
	row: GradeRow;
	palette: GradePalette;
	/** The scopes column's width in the workspace (px). */
	scopesW: number;
	setScopesW: (w: number) => void;
	setOpen: (open: boolean) => void;
	toggle: () => void;
	setRow: (row: GradeRow) => void;
	setPalette: (palette: GradePalette) => void;
}

export const useGrading = create<GradingState>()(
	persist(
		(set, get) => ({
			open: false,
			row: "auto",
			palette: "curves",
			scopesW: 360,
			setScopesW: (scopesW) => set({ scopesW: Math.round(scopesW) }),
			setOpen: (open) => set({ open }),
			toggle: () => set({ open: !get().open }),
			setRow: (row) => set({ row }),
			setPalette: (palette) => set({ palette }),
		}),
		// (open is not kept: the window opens when asked, never by itself at launch)
		{ name: "gaziyav.colour.grading", partialize: (state) => ({ palette: state.palette, scopesW: state.scopesW }) },
	),
);

/** Opens or closes the grading workspace (the «Grading» button, ⌘K «Grading», the action «open-grading»). */
export function toggleGrading(): boolean {
	useGrading.getState().toggle();
	return true;
}
