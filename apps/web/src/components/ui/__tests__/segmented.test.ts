import { describe, expect, test } from "bun:test";
import { FOLD_SEGMENT_PX, segmentsThatFit, stepSegment } from "../segmented";
import { findChromeExecutable, withBrowserFixture } from "./_browser-harness";

const hasChrome = Boolean(findChromeExecutable());
const browserTest = test.skipIf(!hasChrome);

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

describe("UIST-111-03: folded Segmented preserves keyboard focus across real DOM transitions", () => {
	const FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Segmented, type SegmentedItem } from "@/components/ui/segmented";

const SETS: Record<string, readonly SegmentedItem<string>[]> = {
	basic: [
		{ value: "h", label: "Long hue option" },
		{ value: "s", label: "Long saturation option" },
		{ value: "l", label: "Long luminance option" },
	],
	disabled: [
		{ value: "h", label: "Long hue option" },
		{ value: "s", label: "Long saturation option", disabled: true },
		{ value: "l", label: "Long luminance option" },
	],
	ru: [
		{ value: "h", label: "Оттенок цвета" },
		{ value: "s", label: "Насыщенность тона" },
		{ value: "l", label: "Яркость свечения" },
	],
};

function Harness() {
	const [setKey, setSetKey] = useState("basic");
	const [width, setWidth] = useState(150);
	const [value, setValue] = useState("h");

	(window as any).__seg = {
		configure: (opts: { setKey?: string; width?: number; value?: string }) => {
			if (opts.setKey !== undefined) setSetKey(opts.setKey);
			if (opts.width !== undefined) setWidth(opts.width);
			if (opts.value !== undefined) setValue(opts.value);
		},
		getValue: () => value,
	};
	(window as any).__ready = true;

	return (
		<div style={{ padding: 16 }}>
			<div data-testid="box" style={{ width }}>
				<Segmented aria-label="Color channel" value={value} onValueChange={setValue} items={SETS[setKey]} />
			</div>
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

	browserTest("keeps activeElement on [data-segment] across folded ArrowRight/ArrowLeft cycles, wrap-around, disabled items, long RU labels, overflow menu, and resize while focused", async () => {
		await withBrowserFixture({ entrySource: FIXTURE }, async (page) => {
			const snap = () =>
				page.evaluate<{
					value: string;
					visible: string[];
					more: boolean;
					activeTag: string | null;
					activeSeg: string | null;
					activeMore: boolean;
					menuOpen: boolean;
				}>(`({
					value: window.__seg.getValue(),
					visible: [...document.querySelectorAll('[data-segment]')].map((b) => b.dataset.segment),
					more: Boolean(document.querySelector('[data-segment-more]')),
					activeTag: document.activeElement?.tagName ?? null,
					activeSeg: document.activeElement?.getAttribute('data-segment') ?? null,
					activeMore: Boolean(document.activeElement?.hasAttribute('data-segment-more')),
					menuOpen: Boolean(document.querySelector('[role="menu"][data-state="open"]')),
				})`);

			// 1. Positive control: wide container where all segments fit
			await page.evaluate("window.__seg.configure({ setKey: 'basic', width: 620, value: 'h' })");
			await page.wait(80);
			await page.evaluate("document.querySelector('[data-segment=\"h\"]').focus()");
			await page.pressKey("ArrowRight", "ArrowRight", 39);
			const wide = await snap();
			expect(wide.visible).toEqual(["h", "s", "l"]);
			expect(wide.more).toBe(false);
			expect(wide.value).toBe("s");
			expect(wide.activeTag).toBe("BUTTON");
			expect(wide.activeSeg).toBe("s");

			// 2. Folded (only 1 tab + "…" fits): full ArrowRight + ArrowLeft cycles including wrap-around
			await page.evaluate("window.__seg.configure({ setKey: 'basic', width: 150, value: 'h' })");
			await page.wait(100);
			const beforeFolded = await snap();
			expect(beforeFolded.visible).toEqual(["h"]);
			expect(beforeFolded.more).toBe(true);
			await page.evaluate("document.querySelector('[data-segment=\"h\"]').focus()");

			for (const expected of ["s", "l", "h", "s"]) {
				await page.pressKey("ArrowRight", "ArrowRight", 39);
				const state = await snap();
				expect(state.value).toBe(expected);
				expect(state.activeTag).toBe("BUTTON");
				expect(state.activeSeg).toBe(expected);
				expect(state.visible).toContain(expected);
			}
			for (const expected of ["h", "l", "s", "h"]) {
				await page.pressKey("ArrowLeft", "ArrowLeft", 37);
				const state = await snap();
				expect(state.value).toBe(expected);
				expect(state.activeTag).toBe("BUTTON");
				expect(state.activeSeg).toBe(expected);
				expect(state.visible).toContain(expected);
			}

			// 3. Disabled segment skipped cleanly while folded, focus never drops to BODY
			await page.evaluate("window.__seg.configure({ setKey: 'disabled', width: 150, value: 'h' })");
			await page.wait(100);
			await page.evaluate("document.querySelector('[data-segment=\"h\"]').focus()");
			await page.pressKey("ArrowRight", "ArrowRight", 39);
			const skipForward = await snap();
			expect(skipForward.value).toBe("l");
			expect(skipForward.activeSeg).toBe("l");
			expect(skipForward.activeTag).toBe("BUTTON");
			await page.pressKey("ArrowLeft", "ArrowLeft", 37);
			const skipBack = await snap();
			expect(skipBack.value).toBe("h");
			expect(skipBack.activeSeg).toBe("h");
			expect(skipBack.activeTag).toBe("BUTTON");

			// 4. Long Russian labels while folded
			await page.evaluate("window.__seg.configure({ setKey: 'ru', width: 145, value: 'h' })");
			await page.wait(100);
			const ruBefore = await snap();
			expect(ruBefore.visible).toEqual(["h"]);
			expect(ruBefore.more).toBe(true);
			await page.evaluate("document.querySelector('[data-segment=\"h\"]').focus()");
			for (const expected of ["s", "l", "h"]) {
				await page.pressKey("ArrowRight", "ArrowRight", 39);
				const state = await snap();
				expect(state.value).toBe(expected);
				expect(state.activeTag).toBe("BUTTON");
				expect(state.activeSeg).toBe(expected);
			}

			// 5. Overflow menu open: ArrowRight/ArrowLeft must NOT hijack tab selection behind open menu; Escape returns focus to More trigger (NOT BODY)
			await page.evaluate("document.querySelector('[data-segment-more]').focus()");
			await page.pressKey("Enter", "Enter", 13, 120);
			const menuOpened = await snap();
			expect(menuOpened.menuOpen).toBe(true);
			const valueWhenMenuOpened = menuOpened.value;
			await page.pressKey("ArrowRight", "ArrowRight", 39, 80);
			const afterArrowInMenu = await snap();
			expect(afterArrowInMenu.menuOpen).toBe(true);
			expect(afterArrowInMenu.value).toBe(valueWhenMenuOpened);

			// Dismissing overflow menu with Escape restores focus to [data-segment-more] (never BODY)
			await page.pressKey("Escape", "Escape", 27, 60);
			for (let i = 0; i < 30; i++) {
				const mounted = await page.evaluate<boolean>(`Boolean(document.querySelector('[role="menu"]'))`);
				if (!mounted) break;
				await page.wait(30);
			}
			await page.wait(50);
			const afterMenuEscape = await snap();
			expect(afterMenuEscape.menuOpen).toBe(false);
			expect(afterMenuEscape.value).toBe(valueWhenMenuOpened);
			expect(afterMenuEscape.activeTag).toBe("BUTTON");
			expect(afterMenuEscape.activeMore).toBe(true);

			// Re-opening and selecting a folded item from the menu moves focus onto the newly chosen segment button after exit animation
			await page.pressKey("Enter", "Enter", 13, 120);
			expect((await snap()).menuOpen).toBe(true);
			await page.pressKey("Enter", "Enter", 13, 60);
			for (let i = 0; i < 30; i++) {
				const mounted = await page.evaluate<boolean>(`Boolean(document.querySelector('[role="menu"]'))`);
				if (!mounted) break;
				await page.wait(30);
			}
			await page.wait(50);
			const afterMenuSelect = await snap();
			expect(afterMenuSelect.menuOpen).toBe(false);
			expect(afterMenuSelect.value).not.toBe(valueWhenMenuOpened);
			expect(afterMenuSelect.activeTag).toBe("BUTTON");
			expect(afterMenuSelect.activeSeg).toBe(afterMenuSelect.value);

			// 6. Resize while focused: wide -> narrow keeps focus on active segment; narrow(More focused) -> wide restores to active segment
			await page.evaluate("window.__seg.configure({ setKey: 'basic', width: 620, value: 's' })");
			await page.wait(100);
			await page.evaluate("document.querySelector('[data-segment=\"s\"]').focus()");
			await page.evaluate("window.__seg.configure({ width: 150 })");
			await page.wait(120);
			const afterShrink = await snap();
			expect(afterShrink.visible).toEqual(["s"]);
			expect(afterShrink.activeTag).toBe("BUTTON");
			expect(afterShrink.activeSeg).toBe("s");
			await page.pressKey("ArrowRight", "ArrowRight", 39);
			const afterShrinkArrow = await snap();
			expect(afterShrinkArrow.value).toBe("l");
			expect(afterShrinkArrow.activeSeg).toBe("l");

			// Focus on More button, then widen so More unmounts -> focus lands on active tab instead of BODY
			await page.evaluate("document.querySelector('[data-segment-more]').focus()");
			await page.wait(40);
			expect((await snap()).activeMore).toBe(true);
			await page.evaluate("window.__seg.configure({ width: 620 })");
			await page.wait(120);
			const afterWiden = await snap();
			expect(afterWiden.more).toBe(false);
			expect(afterWiden.activeTag).toBe("BUTTON");
			expect(afterWiden.activeSeg).toBe("l");
		});
	}, 25000);
});
