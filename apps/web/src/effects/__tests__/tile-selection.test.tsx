import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pressTile, TileHint } from "../components/tile-selection";

// A tile in the materials panel is added by a double-click. A single click used to leave no trace at all, so the
// tile looked dead (the owner, 06.12): the pressed tile is now marked with a ring, and the panel says what a
// double-click does with it.

const tile = () => ({ style: { boxShadow: "" } });

describe("the pressed tile", () => {
	test("it is marked with a ring, and the mark moves to the next tile", () => {
		const first = tile();
		pressTile(first);
		expect(first.style.boxShadow).toBe("inset 0 0 0 2px var(--primary)");
		const second = tile();
		pressTile(second);
		expect(first.style.boxShadow).toBe("");
		expect(second.style.boxShadow).toBe("inset 0 0 0 2px var(--primary)");
		pressTile(null);
		expect(second.style.boxShadow).toBe("");
	});

	test("the panel's line appears while a tile is marked, and is gone when none is", () => {
		const markup = () => renderToStaticMarkup(React.createElement(TileHint, { hint: "Double-click to add at the playhead, or drag onto the timeline" }));
		pressTile(null);
		expect(markup()).toBe("");
		pressTile(tile());
		const shown = markup();
		expect(shown).toContain("data-tile-hint");
		expect(shown).toContain("Double-click to add at the playhead, or drag onto the timeline");
		pressTile(null);
		expect(markup()).toBe("");
	});
});
