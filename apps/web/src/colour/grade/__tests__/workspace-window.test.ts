// The workspace window's geometry (components/ui/workspace-window-store.ts): where it opens, how it is held inside the
// room, and how many header tools fit before the rest folds into «⋯».
import { describe, expect, test } from "bun:test";
import { defaultWorkspaceRect, fitWorkspaceRect, maximisedWorkspaceRect, toolsThatFit, WORKSPACE_MARGIN } from "@/components/ui/workspace-window-store";

const room = { w: 1440, h: 900, top: 36 };

describe("workspace rectangle", () => {
	test("opens at the whole room less the margin, under the title bar", () => {
		const r = defaultWorkspaceRect(room);
		expect(r).toEqual({ x: WORKSPACE_MARGIN, y: 36 + WORKSPACE_MARGIN, w: 1440 - 2 * WORKSPACE_MARGIN, h: 900 - 36 - 2 * WORKSPACE_MARGIN });
	});
	test("maximised fills the room edge to edge, the title bar free", () => {
		expect(maximisedWorkspaceRect(room)).toEqual({ x: 0, y: 36, w: 1440, h: 864 });
	});
	test("never above the title bar, never off the page, never under its minimum", () => {
		const min = { w: 900, h: 540 };
		expect(fitWorkspaceRect({ x: -50, y: 0, w: 400, h: 300 }, room, min)).toEqual({ x: 0, y: 36, w: 900, h: 540 });
		expect(fitWorkspaceRect({ x: 1400, y: 880, w: 1000, h: 600 }, room, min)).toEqual({ x: 440, y: 300, w: 1000, h: 600 });
		// a room smaller than the minimum: the room
		expect(fitWorkspaceRect({ x: 0, y: 0, w: 2000, h: 2000 }, { w: 800, h: 500, top: 36 }, min)).toEqual({ x: 0, y: 36, w: 800, h: 464 });
	});
});

describe("header tools that fit", () => {
	test("all of them when there is room", () => {
		expect(toolsThatFit([80, 90, 100], 300, 8, 28)).toBe(3);
	});
	test("the last ones fold first, with room kept for «⋯»", () => {
		// 80 + 8 + 90 = 178; + 8 + 28 = 214 ≤ 220 → two fit
		expect(toolsThatFit([80, 90, 100], 220, 8, 28)).toBe(2);
		expect(toolsThatFit([80, 90, 100], 213, 8, 28)).toBe(1);
		expect(toolsThatFit([80, 90, 100], 40, 8, 28)).toBe(0);
	});
	test("exactly the room: no fold", () => {
		expect(toolsThatFit([100, 100], 208, 8, 28)).toBe(2);
	});
});
