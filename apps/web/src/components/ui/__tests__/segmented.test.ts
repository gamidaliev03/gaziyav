import { describe, expect, test } from "bun:test";
import { FOLD_SEGMENT_PX, segmentsThatFit, stepSegment } from "../segmented";

const items = [
	{ value: "sfx", label: "Sounds" },
	{ value: "music", label: "Music" },
	{ value: "mine", label: "Saved" },
	{ value: "web", label: "Online" },
] as const;

// ←/→ in a segmented switch (panel sections, export format) move like macOS segmented controls.
describe("segmented: arrow keys", () => {
	test("→ and ← move to the neighbour", () => {
		expect(stepSegment(items, "sfx", 1)).toBe("music");
		expect(stepSegment(items, "mine", -1)).toBe("music");
	});

	test("the ends wrap around", () => {
		expect(stepSegment(items, "web", 1)).toBe("sfx");
		expect(stepSegment(items, "sfx", -1)).toBe("web");
	});

	test("disabled segments are skipped", () => {
		const withDisabled = [items[0], { ...items[1], disabled: true }, items[2], items[3]];
		expect(stepSegment(withDisabled, "sfx", 1)).toBe("mine");
		expect(stepSegment(withDisabled, "mine", -1)).toBe("sfx");
	});

	test("nothing else to choose: no change", () => {
		expect(stepSegment([items[0]], "sfx", 1)).toBeNull();
		expect(stepSegment([{ ...items[0], disabled: true }], "sfx", 1)).toBeNull();
	});

	test("from a value that is not a segment: → the first, ← the last", () => {
		expect(stepSegment<string>(items, "gone", 1)).toBe("sfx");
		expect(stepSegment<string>(items, "gone", -1)).toBe("web");
	});
});

// a label is never cut: what does not fit folds into «⋯», the chosen segment always stays in the row
describe("segmented: lack of room", () => {
	const w = [60, 70, 80, 90];
	test("all fit: all shown", () => {
		expect(segmentsThatFit(w, 300, 0)).toEqual([0, 1, 2, 3]);
	});
	test("too narrow: the first ones that fit beside «⋯»", () => {
		expect(segmentsThatFit(w, 160 + FOLD_SEGMENT_PX, 0)).toEqual([0, 1]);
	});
	test("the chosen one takes the last place", () => {
		expect(segmentsThatFit(w, 160 + FOLD_SEGMENT_PX, 3)).toEqual([0, 3]);
	});
	test("no room at all: only the chosen one", () => {
		expect(segmentsThatFit(w, 40, 2)).toEqual([2]);
	});
});
