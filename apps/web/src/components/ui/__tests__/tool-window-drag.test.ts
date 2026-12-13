import { describe, expect, test } from "bun:test";
import { beginToolWindowDrag, type DragHandleTarget, type DragWindowTarget } from "../tool-window";
import { computeDragRect, fitToolRect, TITLE_BAR, type ToolRect, type ToolResizeEdge } from "../tool-window-store";

class FakeTarget implements DragHandleTarget, DragWindowTarget {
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
		const snapshot = [...(this.listeners.get(type) ?? [])];
		for (const listener of snapshot) {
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

const VIEW = { w: 1200, h: 800 };
const MIN = { w: 320, h: 240 };
const START: ToolRect = { x: 100, y: 120, w: 400, h: 300 };

describe("UX-05: floating tool-window drag/resize transactions", () => {
	test("pointercancel followed by lostpointercapture restores the starting rect with zero persisted commits", () => {
		const handle = new FakeTarget();
		const win = new FakeTarget();
		const previews: ToolRect[] = [];
		const commits: ToolRect[] = [];
		const cancels: ToolRect[] = [];

		const tx = beginToolWindowDrag({
			handle,
			win,
			pointerId: 1,
			edge: "se",
			startX: 500,
			startY: 420,
			startRect: START,
			view: VIEW,
			minSize: MIN,
			onPreview: (r) => previews.push(r),
			onCommit: (r) => commits.push(r),
			onCancel: (r) => cancels.push(r),
		});

		handle.dispatch("pointermove", { pointerId: 1, clientX: 580, clientY: 460 });
		expect(previews.at(-1)).toEqual({ x: 100, y: 120, w: 480, h: 340 });

		handle.dispatch("pointercancel", { pointerId: 1 });
		handle.dispatch("lostpointercapture", { pointerId: 1 });

		expect(tx.isActive()).toBe(false);
		expect(commits).toEqual([]);
		expect(cancels).toEqual([START]);
		expect(handle.listenerCount()).toBe(0);
		expect(win.listenerCount()).toBe(0);
		expect(handle.captured.size).toBe(0);
	});

	test("Escape during resize cancels, stops propagation, restores start rect, and commits nothing", () => {
		const handle = new FakeTarget();
		const win = new FakeTarget();
		const commits: ToolRect[] = [];
		const cancels: ToolRect[] = [];

		beginToolWindowDrag({
			handle,
			win,
			pointerId: 3,
			edge: "se",
			startX: 500,
			startY: 420,
			startRect: START,
			view: VIEW,
			minSize: MIN,
			onPreview: () => {},
			onCommit: (r) => commits.push(r),
			onCancel: (r) => cancels.push(r),
		});

		handle.dispatch("pointermove", { pointerId: 3, clientX: 580, clientY: 460 });

		let prevented = false;
		let stopped = false;
		win.dispatch("keydown", {
			key: "Escape",
			preventDefault: () => { prevented = true; },
			stopPropagation: () => { stopped = true; },
		});

		expect(prevented).toBe(true);
		expect(stopped).toBe(true);
		expect(commits).toEqual([]);
		expect(cancels).toEqual([START]);
		expect(handle.listenerCount()).toBe(0);
		expect(win.listenerCount()).toBe(0);
	});

	test("unrelated second pointer cannot move, cancel, or commit the active drag; matching pointerup commits once", () => {
		const handle = new FakeTarget();
		const win = new FakeTarget();
		const previews: ToolRect[] = [];
		const commits: ToolRect[] = [];
		const cancels: ToolRect[] = [];

		const tx = beginToolWindowDrag({
			handle,
			win,
			pointerId: 1,
			edge: "se",
			startX: 500,
			startY: 420,
			startRect: START,
			view: VIEW,
			minSize: MIN,
			onPreview: (r) => previews.push(r),
			onCommit: (r) => commits.push(r),
			onCancel: (r) => cancels.push(r),
		});

		// Second pointer events are ignored
		handle.dispatch("pointermove", { pointerId: 2, clientX: 900, clientY: 700 });
		handle.dispatch("pointerup", { pointerId: 2 });
		handle.dispatch("pointercancel", { pointerId: 2 });
		handle.dispatch("lostpointercapture", { pointerId: 2 });
		expect(tx.isActive()).toBe(true);
		expect(previews).toEqual([]);
		expect(commits).toEqual([]);
		expect(cancels).toEqual([]);

		// Initiating pointer moves +80 x +40 and releases normally
		handle.dispatch("pointermove", { pointerId: 1, clientX: 580, clientY: 460 });
		handle.dispatch("pointerup", { pointerId: 1 });
		// A trailing lostpointercapture after commit must not cancel or re-commit
		handle.dispatch("lostpointercapture", { pointerId: 1 });

		expect(tx.isActive()).toBe(false);
		expect(commits).toEqual([{ x: 100, y: 120, w: 480, h: 340 }]);
		expect(cancels).toEqual([]);
		expect(handle.listenerCount()).toBe(0);
		expect(win.listenerCount()).toBe(0);
	});

	test("unexpected lostpointercapture, window blur, and host unmount each roll back without committing", () => {
		for (const trigger of ["lostcapture", "blur", "unmount"] as const) {
			const handle = new FakeTarget();
			const win = new FakeTarget();
			const commits: ToolRect[] = [];
			const cancels: ToolRect[] = [];

			const tx = beginToolWindowDrag({
				handle,
				win,
				pointerId: 7,
				edge: "move",
				startX: 200,
				startY: 140,
				startRect: START,
				view: VIEW,
				minSize: MIN,
				onPreview: () => {},
				onCommit: (r) => commits.push(r),
				onCancel: (r) => cancels.push(r),
			});

			handle.dispatch("pointermove", { pointerId: 7, clientX: 350, clientY: 260 });
			if (trigger === "lostcapture") handle.dispatch("lostpointercapture", { pointerId: 7 });
			else if (trigger === "blur") win.dispatch("blur", {});
			else tx.cancel();

			expect(commits).toEqual([]);
			expect(cancels).toEqual([START]);
			expect(handle.listenerCount()).toBe(0);
			expect(win.listenerCount()).toBe(0);
		}
	});

	test("fitToolRect refits saved offscreen coordinates onto a smaller display keeping Close and Restore reachable", () => {
		const savedOnLargeDisplay: ToolRect = { x: 1800, y: 900, w: 960, h: 720 };
		const smallDisplay = { w: 720, h: 520 };
		const fitted = fitToolRect(savedOnLargeDisplay, smallDisplay, MIN);

		expect(fitted.x).toBeGreaterThanOrEqual(8);
		expect(fitted.y).toBeGreaterThanOrEqual(TITLE_BAR + 4);
		expect(fitted.x + fitted.w).toBeLessThanOrEqual(smallDisplay.w - 8);
		expect(fitted.y + fitted.h).toBeLessThanOrEqual(smallDisplay.h - 8);

		// Sanitizes non-finite persisted values without producing NaN
		const sanitized = fitToolRect(
			{ x: Number.NaN, y: Number.POSITIVE_INFINITY, w: Number.NaN, h: -50 },
			smallDisplay,
			MIN,
		);
		expect(Number.isFinite(sanitized.x)).toBe(true);
		expect(Number.isFinite(sanitized.y)).toBe(true);
		expect(sanitized.w).toBeGreaterThanOrEqual(MIN.w);
		expect(sanitized.h).toBeGreaterThanOrEqual(MIN.h);
	});
});

describe("UIST-111-05: ToolWindow commits matching pointerup coordinates across move and all 8 resize edges", () => {
	const EDGES: ReadonlyArray<ToolResizeEdge | "move"> = ["move", "n", "s", "e", "w", "ne", "nw", "se", "sw"];

	test("recomputes final rect from matching pointerup coords when they differ from last pointermove (all 8 edges + move)", () => {
		const startRect: ToolRect = { x: 200, y: 180, w: 480, h: 360 };
		const startX = 400;
		const startY = 300;

		for (const edge of EDGES) {
			const handle = new FakeTarget();
			const win = new FakeTarget();
			const previews: ToolRect[] = [];
			const commits: ToolRect[] = [];
			const cancels: ToolRect[] = [];

			beginToolWindowDrag({
				handle,
				win,
				pointerId: 11,
				edge,
				startX,
				startY,
				startRect,
				view: VIEW,
				minSize: MIN,
				onPreview: (r) => previews.push(r),
				onCommit: (r) => commits.push(r),
				onCancel: (r) => cancels.push(r),
			});

			// Intermediate move: +40, +25
			handle.dispatch("pointermove", { pointerId: 11, clientX: 440, clientY: 325 });
			// Final release jumps further (coalesced / fast release): +95.4, +60.6 (also covers 125%/150% fractional coords)
			handle.dispatch("pointerup", { pointerId: 11, clientX: 495.4, clientY: 360.6 });

			const expected = computeDragRect({
				startRect,
				edge,
				dx: 495.4 - startX,
				dy: 360.6 - startY,
				view: VIEW,
				minSize: MIN,
			});
			expect({ edge, commit: commits[0] }).toEqual({ edge, commit: expected });
			expect(commits[0]).not.toEqual(previews[0]);
			expect(cancels).toEqual([]);
			expect(handle.listenerCount()).toBe(0);
			expect(win.listenerCount()).toBe(0);
		}
	});

	test("control: matching pointermove and pointerup coords produce identical rect; clamping holds on overshoot pointerup", () => {
		const handle = new FakeTarget();
		const win = new FakeTarget();
		const commits: ToolRect[] = [];
		beginToolWindowDrag({
			handle,
			win,
			pointerId: 4,
			edge: "move",
			startX: 150,
			startY: 140,
			startRect: START,
			view: VIEW,
			minSize: MIN,
			onPreview: () => {},
			onCommit: (r) => commits.push(r),
			onCancel: () => {},
		});
		handle.dispatch("pointermove", { pointerId: 4, clientX: 250, clientY: 200 });
		handle.dispatch("pointerup", { pointerId: 4, clientX: 250, clientY: 200 });
		expect(commits).toEqual([{ x: 200, y: 180, w: 400, h: 300 }]);

		// Zero intermediate pointermove + overshoot pointerup still clamps to viewport
		const handle2 = new FakeTarget();
		const win2 = new FakeTarget();
		const commits2: ToolRect[] = [];
		beginToolWindowDrag({
			handle: handle2,
			win: win2,
			pointerId: 5,
			edge: "move",
			startX: 150,
			startY: 140,
			startRect: START,
			view: VIEW,
			minSize: MIN,
			onPreview: () => {},
			onCommit: (r) => commits2.push(r),
			onCancel: () => {},
		});
		handle2.dispatch("pointerup", { pointerId: 5, clientX: 5000, clientY: -500 });
		expect(commits2).toEqual([fitToolRect({ x: 4950, y: -520, w: 400, h: 300 }, VIEW, MIN)]);
	});
});
