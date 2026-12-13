// The workspace window's geometry (components/ui/workspace-window-store.ts): where it opens, how it is held inside the
// room, and how many header tools fit before the rest folds into «⋯».
import { describe, expect, test } from "bun:test";
import { findChromeExecutable, withBrowserFixture } from "@/components/ui/__tests__/_browser-harness";
import {
	beginWorkspaceWindowDrag,
	computeWorkspaceDragRect,
	type WorkspaceDragHandleTarget,
	type WorkspaceDragWindowTarget,
	type WorkspaceResizeEdge,
} from "@/components/ui/workspace-window";
import {
	defaultWorkspaceRect,
	fitWorkspaceRect,
	maximisedWorkspaceRect,
	toolsThatFit,
	WORKSPACE_MARGIN,
	type WorkspaceRect,
} from "@/components/ui/workspace-window-store";

const hasChrome = Boolean(findChromeExecutable());
const browserTest = test.skipIf(!hasChrome);

class FakeTarget implements WorkspaceDragHandleTarget, WorkspaceDragWindowTarget {
	listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
	captured = new Set<number>();

	addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
		let set = this.listeners.get(type);
		if (!set) {
			set = new Set();
			this.listeners.set(type, set);
		}
		set.add(listener);
	}

	removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
		this.listeners.get(type)?.delete(listener);
	}

	setPointerCapture(pointerId: number) {
		this.captured.add(pointerId);
	}

	releasePointerCapture(pointerId: number) {
		this.captured.delete(pointerId);
	}

	hasPointerCapture(pointerId: number) {
		return this.captured.has(pointerId);
	}

	dispatch(type: string, event: Record<string, unknown>) {
		for (const listener of [...(this.listeners.get(type) ?? [])]) {
			if (typeof listener === "function") listener(event as unknown as Event);
			else listener.handleEvent(event as unknown as Event);
		}
	}

	listenerCount(): number {
		let total = 0;
		for (const set of this.listeners.values()) total += set.size;
		return total;
	}
}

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

describe("UIST-111-05: WorkspaceWindow pointerup commit & cancellation lifecycle", () => {
	const minSize = { w: 480, h: 320 };
	const EDGES: ReadonlyArray<WorkspaceResizeEdge | "move"> = ["move", "n", "s", "e", "w", "ne", "nw", "se", "sw"];

	test("exact native repro: pointerdown(50,68) -> pointermove(110,108) -> pointerup(150,128) commits (110,106,860,544)", () => {
		const handle = new FakeTarget();
		const win = new FakeTarget();
		const previews: WorkspaceRect[] = [];
		const commits: WorkspaceRect[] = [];
		const cancels: WorkspaceRect[] = [];

		beginWorkspaceWindowDrag({
			handle,
			win,
			pointerId: 1,
			edge: "move",
			startX: 50,
			startY: 68,
			startRect: { x: 10, y: 46, w: 860, h: 544 },
			room,
			minSize,
			onPreview: (r) => previews.push(r),
			onCommit: (r) => commits.push(r),
			onCancel: (r) => cancels.push(r),
		});

		handle.dispatch("pointermove", { pointerId: 1, clientX: 110, clientY: 108 });
		expect(previews).toEqual([{ x: 70, y: 86, w: 860, h: 544 }]);

		handle.dispatch("pointerup", { pointerId: 1, clientX: 150, clientY: 128 });
		// Trailing lostpointercapture after commit must not cancel or double-commit
		handle.dispatch("lostpointercapture", { pointerId: 1 });

		expect(commits).toEqual([{ x: 110, y: 106, w: 860, h: 544 }]);
		expect(cancels).toEqual([]);
		expect(handle.listenerCount()).toBe(0);
		expect(win.listenerCount()).toBe(0);
		expect(handle.captured.size).toBe(0);
	});

	test("drag and all 8 resize edges commit exact pointerup rect when pointerup differs from last pointermove", () => {
		const startRect: WorkspaceRect = { x: 220, y: 160, w: 700, h: 480 };
		const startX = 500;
		const startY = 300;

		for (const edge of EDGES) {
			const handle = new FakeTarget();
			const win = new FakeTarget();
			const previews: WorkspaceRect[] = [];
			const commits: WorkspaceRect[] = [];

			beginWorkspaceWindowDrag({
				handle,
				win,
				pointerId: 2,
				edge,
				startX,
				startY,
				startRect,
				room,
				minSize,
				onPreview: (r) => previews.push(r),
				onCommit: (r) => commits.push(r),
				onCancel: () => {},
			});

			handle.dispatch("pointermove", { pointerId: 2, clientX: 540, clientY: 325 });
			handle.dispatch("pointerup", { pointerId: 2, clientX: 612.5, clientY: 374.5 });

			const expected = computeWorkspaceDragRect(edge, { x: startX, y: startY, rect: startRect }, 612.5, 374.5, room, minSize);
			expect({ edge, commit: commits[0] }).toEqual({ edge, commit: expected });
			expect(commits[0]).not.toEqual(previews[0]);
			expect(handle.listenerCount()).toBe(0);
			expect(win.listenerCount()).toBe(0);
		}
	});

	test("control: identical pointermove and pointerup coords match; unrelated pointerId is ignored", () => {
		const handle = new FakeTarget();
		const win = new FakeTarget();
		const commits: WorkspaceRect[] = [];
		const previews: WorkspaceRect[] = [];
		const cancels: WorkspaceRect[] = [];

		const tx = beginWorkspaceWindowDrag({
			handle,
			win,
			pointerId: 10,
			edge: "move",
			startX: 50,
			startY: 68,
			startRect: { x: 10, y: 46, w: 860, h: 544 },
			room,
			minSize,
			onPreview: (r) => previews.push(r),
			onCommit: (r) => commits.push(r),
			onCancel: (r) => cancels.push(r),
		});

		// Second pointer must not move, commit, or cancel the active drag
		handle.dispatch("pointermove", { pointerId: 99, clientX: 400, clientY: 400 });
		handle.dispatch("pointerup", { pointerId: 99, clientX: 400, clientY: 400 });
		handle.dispatch("pointercancel", { pointerId: 99 });
		handle.dispatch("lostpointercapture", { pointerId: 99 });
		expect(tx.isActive()).toBe(true);
		expect(previews).toEqual([]);
		expect(commits).toEqual([]);
		expect(cancels).toEqual([]);

		handle.dispatch("pointermove", { pointerId: 10, clientX: 110, clientY: 108 });
		handle.dispatch("pointerup", { pointerId: 10, clientX: 110, clientY: 108 });
		expect(commits).toEqual([{ x: 70, y: 86, w: 860, h: 544 }]);
		expect(cancels).toEqual([]);
	});

	test("negative controls: Escape, pointercancel, blur, lostpointercapture, and unmount cancel cleanly without committing", () => {
		const startRect: WorkspaceRect = { x: 70, y: 86, w: 860, h: 544 };
		for (const trigger of ["escape", "pointercancel", "blur", "lostpointercapture", "unmount"] as const) {
			const handle = new FakeTarget();
			const win = new FakeTarget();
			const commits: WorkspaceRect[] = [];
			const cancels: WorkspaceRect[] = [];

			const tx = beginWorkspaceWindowDrag({
				handle,
				win,
				pointerId: 5,
				edge: "move",
				startX: 100,
				startY: 100,
				startRect,
				room,
				minSize,
				onPreview: () => {},
				onCommit: (r) => commits.push(r),
				onCancel: (r) => cancels.push(r),
			});

			handle.dispatch("pointermove", { pointerId: 5, clientX: 145, clientY: 140 });
			if (trigger === "escape") {
				let prevented = false;
				let stopped = false;
				win.dispatch("keydown", {
					key: "Escape",
					preventDefault: () => { prevented = true; },
					stopPropagation: () => { stopped = true; },
				});
				expect(prevented).toBe(true);
				expect(stopped).toBe(true);
			} else if (trigger === "pointercancel") {
				handle.dispatch("pointercancel", { pointerId: 5 });
			} else if (trigger === "blur") {
				win.dispatch("blur", {});
			} else if (trigger === "lostpointercapture") {
				handle.dispatch("lostpointercapture", { pointerId: 5 });
			} else {
				tx.cancel();
			}

			expect(tx.isActive()).toBe(false);
			expect(commits).toEqual([]);
			expect(cancels).toEqual([startRect]);
			expect(handle.listenerCount()).toBe(0);
			expect(win.listenerCount()).toBe(0);
			expect(handle.captured.size).toBe(0);
		}
	});

	browserTest("real WorkspaceWindow DOM in Chromium commits pointerup rect on move/resize and rolls back on Escape and unmount", async () => {
		const FIXTURE = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceWindow } from "@/components/ui/workspace-window";
import { useWorkspaceWindows, type WorkspaceRect } from "@/components/ui/workspace-window-store";

function Harness() {
	const [open, setOpen] = useState(true);
	const [closeCount, setCloseCount] = useState(0);
	(window as any).__ws = {
		setOpen,
		getCloseCount: () => closeCount,
		setRect: (r: WorkspaceRect) => useWorkspaceWindows.getState().setRect("mixer", r),
		getRect: () => useWorkspaceWindows.getState().rects["mixer"],
	};
	(window as any).__ready = true;
	return (
		<TooltipProvider>
			{open && (
				<WorkspaceWindow
					id="mixer"
					title="Mixer"
					minSize={{ w: 480, h: 320 }}
					onClose={() => {
						setCloseCount((c) => c + 1);
						setOpen(false);
					}}
				>
					<div>Body</div>
				</WorkspaceWindow>
			)}
		</TooltipProvider>
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
`;

		await withBrowserFixture(
			{
				entrySource: FIXTURE,
				bodyHtml: '<div class="pc-header studio-titlebar" style="height:36px"></div><div id="root"></div>',
			},
			async (page) => {
				await page.evaluate("window.__ws.setRect({ x: 10, y: 46, w: 860, h: 544 })");
				await page.wait(80);

				// 1. Move with differing pointerup coords -> exact (110, 106, 860, 544)
				const moved = await page.evaluate<{ rect: WorkspaceRect; attr: string | null }>(`(() => {
					const header = document.querySelector('[data-workspace-header]');
					header.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 50, clientY: 68, bubbles: true }));
					header.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, button: 0, clientX: 110, clientY: 108, bubbles: true }));
					header.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0, clientX: 150, clientY: 128, bubbles: true }));
					return {
						rect: window.__ws.getRect(),
						attr: document.querySelector('[data-workspace="mixer"]')?.getAttribute('data-workspace-rect') ?? null,
					};
				})()`);
				expect(moved.rect).toEqual({ x: 110, y: 106, w: 860, h: 544 });
				await page.wait(40);
				expect(await page.evaluate<string | null>(`document.querySelector('[data-workspace="mixer"]')?.getAttribute('data-workspace-rect') ?? null`)).toBe("110,106,860,544");

				// 2. SE resize with differing pointerup coords -> commits final pointerup size
				const resized = await page.evaluate<WorkspaceRect>(`(() => {
					const se = document.querySelector('[data-workspace-resize="se"]');
					se.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 0, clientX: 970, clientY: 650, bubbles: true }));
					se.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, button: 0, clientX: 1000, clientY: 680, bubbles: true }));
					se.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, button: 0, clientX: 1050, clientY: 710, bubbles: true }));
					return window.__ws.getRect();
				})()`);
				expect(resized).toEqual({ x: 110, y: 106, w: 940, h: 604 });

				// 3. Negative control: Escape during active drag cancels drag and restores prior rect without saving intermediate coords
				await page.evaluate(`(() => {
					const header = document.querySelector('[data-workspace-header]');
					header.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, button: 0, clientX: 150, clientY: 120, bubbles: true }));
					header.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, button: 0, clientX: 250, clientY: 200, bubbles: true }));
				})()`);
				await page.wait(40);
				await page.pressKey("Escape", "Escape", 27, 60);
				const afterEsc = await page.evaluate<{ rect: WorkspaceRect; attr: string | null; closeCount: number }>(`({
					rect: window.__ws.getRect(),
					attr: document.querySelector('[data-workspace="mixer"]')?.getAttribute('data-workspace-rect') ?? null,
					closeCount: window.__ws.getCloseCount(),
				})`);
				expect(afterEsc.rect).toEqual({ x: 110, y: 106, w: 940, h: 604 });
				expect(afterEsc.attr).toBe("110,106,940,604");
				expect(afterEsc.closeCount).toBe(0);

				// 4. Negative control: unmount during active drag cancels cleanly without committing intermediate rect
				await page.evaluate(`(() => {
					const header = document.querySelector('[data-workspace-header]');
					header.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 4, button: 0, clientX: 150, clientY: 120, bubbles: true }));
					header.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, button: 0, clientX: 300, clientY: 220, bubbles: true }));
					window.__ws.setOpen(false);
				})()`);
				await page.wait(60);
				expect(await page.evaluate<WorkspaceRect>("window.__ws.getRect()")).toEqual({ x: 110, y: 106, w: 940, h: 604 });
			},
		);
	}, 25000);
});
