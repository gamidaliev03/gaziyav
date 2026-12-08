// The wire in the hand: the card under the pointer, whether it takes the wire, the port it would land on and the
// wire it would replace — so that card lights, the others that cannot take it dim, and the replaced wire shows.
import { create } from "zustand";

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
