// A tile in the materials panel is added by a double-click, so that a stray click never changes the project (the
// rule of the panels). But a click that leaves no trace at all makes the tile look dead (the owner, 06.12): the tile
// that was pressed is now marked with a ring, and the panel says what a double-click does with it.
//
// The ring is drawn on the tile's own element (its own box-shadow), so pressing a tile does not re-render the panel —
// Effects alone has hundreds of tiles. Only the panel's line about the double-click re-renders.
//
// One listener marks every panel's tiles (they all carry data-asset-tile); each panel draws its own line, because
// what a double-click does with its tiles is its own (add at the playhead, apply to a cut, add to the timeline).
"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useT } from "@/i18n";

/** The ring on the pressed tile, inside its own edge (an outside ring is cut off by the scrolling list). */
const RING = "inset 0 0 0 2px var(--primary)";

/** The tile's own element: the ring is drawn on it. */
export interface MarkableTile {
	style: { boxShadow: string };
}

let marked: MarkableTile | null = null;
const listeners = new Set<() => void>();

function emit(): void {
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** The tile that is marked now (null when none is). */
export function useMarkedTile(): MarkableTile | null {
	return useSyncExternalStore(
		subscribe,
		() => marked,
		() => marked,
	);
}

/** Marks the tile that was pressed and takes the mark off the one before it. */
export function pressTile(element: MarkableTile | null): void {
	if (marked && marked !== element) marked.style.boxShadow = "";
	marked = element;
	if (element) element.style.boxShadow = RING;
	emit();
}

/**
 * The panel's line about the double-click, shown while a tile is marked. `hint` is the English key of what the
 * panel's tiles do ("Double-click to add at the playhead, or drag onto the timeline").
 */
export function TileHint({ hint }: { hint: string }) {
	const t = useT();
	const marked = useMarkedTile();
	// The panel that is left takes the mark with it: the next panel must not say what the last one did.
	useEffect(
		() => () => {
			if (marked) marked.style.boxShadow = "";
		},
		[marked],
	);
	if (!marked) return null;
	return (
		<p data-tile-hint className="text-muted-foreground shrink-0 px-1 pb-3 text-[11px] leading-tight">
			{t(hint)}
		</p>
	);
}

// The pressed tile is marked wherever it is: one listener for every panel's tiles.
if (typeof document !== "undefined") {
	document.addEventListener(
		"click",
		(event) => {
			// Only a tile is marked: a click elsewhere (the timeline) leaves the mark where it was.
			const tile = (event.target as Element | null)?.closest?.("[data-asset-tile]");
			if (tile instanceof HTMLElement) pressTile(tile);
		},
		true,
	);
}
