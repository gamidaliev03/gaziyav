// Two small pieces of the window's state the cards read (never saved, never undone):
//   - the board's «Run» as it stands now (run/index.ts previewBoard: what it makes, its price per node, what waits
//     for the person), asked again a moment after the board stops changing;
//   - the wire in the hand: the card under the pointer, whether it takes the wire, the port it would land on and the
//     wire it would replace — so that card lights, the others that cannot take it dim, and the replaced wire shows.
import { create } from "zustand";
import type { BoardPreview } from "../run";

export const useBoardRun = create<{ preview: BoardPreview | null }>(() => ({ preview: null }));

export interface WireHover {
	/** The card under the pointer (null: the ground). */
	over: string | null;
	ok: boolean;
	port?: string;
	replaces: string[];
}

export const useWireHover = create<WireHover>(() => ({ over: null, ok: false, replaces: [] }));

/** A card whose first field takes the cursor once it is on the board (a chain built from «В канве»). */
export const useCanvasFocus = create<{ id: string | null }>(() => ({ id: null }));
