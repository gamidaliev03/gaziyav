import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	loadThumbnailSources,
	getThumbnailSourceCacheStats,
	resetThumbnailSourcesForTest,
	StillBitmapCache,
	StillThumbnailDispatcher,
	type StillDispatcherClock,
} from "@/effects/components/fx-thumbnail";

interface TrackedBitmap extends ImageBitmap {
	readonly id: number;
	closed: boolean;
	closeCalls: number;
	drawCount: number;
	simulateDraw: () => void;
}

function makeBitmapFactory() {
	let nextId = 1;
	const created: TrackedBitmap[] = [];
	let doubleCloses = 0;
	let closedDraws = 0;

	const create = (): TrackedBitmap => {
		const bmp: TrackedBitmap = {
			id: nextId++,
			width: 192,
			height: 192,
			closed: false,
			closeCalls: 0,
			drawCount: 0,
			close() {
				this.closeCalls++;
				if (this.closed) {
					doubleCloses++;
					throw new Error(`Double close on bitmap #${this.id}`);
				}
				this.closed = true;
			},
			simulateDraw() {
				if (this.closed) {
					closedDraws++;
					throw new Error(`Draw on closed bitmap #${this.id}`);
				}
				this.drawCount++;
			},
		};
		created.push(bmp);
		return bmp;
	};

	return {
		create,
		created,
		stats: () => ({
			createdCount: created.length,
			closedCount: created.filter((b) => b.closed).length,
			doubleCloses,
			closedDraws,
		}),
	};
}

function makeFakeClock() {
	let nowMs = 1000;
	const frames: Array<() => void> = [];
	const delays: Array<{ cb: () => void; at: number }> = [];
	const clock: StillDispatcherClock = {
		now: () => nowMs,
		scheduleFrame: (cb) => frames.push(cb),
		scheduleDelay: (cb, ms) => delays.push({ cb, at: nowMs + ms }),
	};
	return {
		clock,
		advance: (ms: number) => {
			nowMs += ms;
			const due = delays.filter((d) => d.at <= nowMs);
			for (const d of due) {
				const idx = delays.indexOf(d);
				if (idx >= 0) delays.splice(idx, 1);
				d.cb();
			}
		},
		pumpFrame: async () => {
			const cb = frames.shift();
			if (!cb) return false;
			cb();
			await Promise.resolve();
			await Promise.resolve();
			return true;
		},
		pendingFrames: () => frames.length,
	};
}

describe("PERF-07: visible effect tiles bypass abandoned thumbnail jobs", () => {
	test("with 300 cancelled entries, the next visible job starts on animation frame 1", async () => {
		const bitmaps = makeBitmapFactory();
		const fakeClock = makeFakeClock();
		const cache = new StillBitmapCache(() => 100);
		const dispatcher = new StillThumbnailDispatcher(cache, fakeClock.clock);

		const unsubscribers: Array<() => void> = [];
		let cancelledCallbacks = 0;
		for (let i = 0; i < 300; i++) {
			const unsub = dispatcher.subscribe({
				key: `abandoned:${i}`,
				priority: "overscan",
				render: async () => bitmaps.create(),
				onBitmap: () => {
					cancelledCallbacks++;
				},
			});
			unsubscribers.push(unsub);
		}
		for (const unsub of unsubscribers) unsub();

		let visiblePainted = false;
		dispatcher.subscribe({
			key: "visible:target",
			priority: "visible",
			render: async () => bitmaps.create(),
			onBitmap: (lease) => {
				(lease.bitmap as TrackedBitmap).simulateDraw();
				visiblePainted = true;
			},
		});

		// Must start and paint within 2 eligible animation frames (starts on frame 1!)
		await fakeClock.pumpFrame();
		expect(visiblePainted).toBe(true);
		expect(cancelledCallbacks).toBe(0);
		expect(dispatcher.getStats().startedCount).toBe(1);
	});

	test("50 subscribers to one key trigger exactly one render and visible jobs run ahead of overscan", async () => {
		const bitmaps = makeBitmapFactory();
		const fakeClock = makeFakeClock();
		const cache = new StillBitmapCache(() => 100);
		const dispatcher = new StillThumbnailDispatcher(cache, fakeClock.clock);

		const order: string[] = [];
		dispatcher.subscribe({
			key: "overscan:1",
			priority: "overscan",
			render: async () => {
				order.push("overscan:1");
				return bitmaps.create();
			},
			onBitmap: () => {},
		});

		let renderCalls = 0;
		let paintedCount = 0;
		for (let i = 0; i < 50; i++) {
			dispatcher.subscribe({
				key: "shared:visible",
				priority: "visible",
				render: async () => {
					renderCalls++;
					order.push("shared:visible");
					return bitmaps.create();
				},
				onBitmap: () => {
					paintedCount++;
				},
			});
		}

		await fakeClock.pumpFrame();
		expect(renderCalls).toBe(1);
		expect(paintedCount).toBe(50);
		expect(order[0]).toBe("shared:visible");

		await fakeClock.pumpFrame();
		expect(order).toEqual(["shared:visible", "overscan:1"]);
	});

	test("scoped grid scroll defers dispatch while unrelated scrolling never starves visible tiles", async () => {
		const bitmaps = makeBitmapFactory();
		const fakeClock = makeFakeClock();
		const cache = new StillBitmapCache(() => 100);
		const dispatcher = new StillThumbnailDispatcher(cache, fakeClock.clock);

		dispatcher.markGridScroll();
		let painted = false;
		dispatcher.subscribe({
			key: "tile:1",
			priority: "visible",
			render: async () => bitmaps.create(),
			onBitmap: () => {
				painted = true;
			},
		});

		await fakeClock.pumpFrame();
		expect(painted).toBe(false); // deferred while grid scrolls

		fakeClock.advance(260);
		await Promise.resolve();
		await Promise.resolve();
		expect(painted).toBe(true); // resumes after scroll settles
	});
});

describe("PERF-08: recover thumbnail source after transient image failure", () => {
	const originalImage = globalThis.Image;
	const originalOffscreenCanvas = globalThis.OffscreenCanvas;

	beforeEach(() => {
		resetThumbnailSourcesForTest();
	});

	afterEach(() => {
		resetThumbnailSourcesForTest();
		globalThis.Image = originalImage;
		globalThis.OffscreenCanvas = originalOffscreenCanvas;
	});

	test("20 concurrent requests share 1 load; failure clears pending map; recovery succeeds on load #2; revisit hits cache", async () => {
		let srcAssignments = 0;
		let failNext = true;

		class StubOffscreenCanvas {
			width: number;
			height: number;
			constructor(w: number, h: number) {
				this.width = w;
				this.height = h;
			}
			getContext() {
				return {
					filter: "",
					translate: () => {},
					scale: () => {},
					drawImage: () => {},
				};
			}
		}

		class StubImage {
			naturalWidth = 192;
			naturalHeight = 192;
			onload: (() => void) | null = null;
			onerror: (() => void) | null = null;
			set src(_value: string) {
				srcAssignments++;
				const shouldFail = failNext;
				queueMicrotask(() => {
					if (shouldFail) this.onerror?.();
					else this.onload?.();
				});
			}
		}

		globalThis.Image = StubImage as unknown as typeof Image;
		globalThis.OffscreenCanvas = StubOffscreenCanvas as unknown as typeof OffscreenCanvas;

		// 20 concurrent initial requests during transient outage share 1 load
		const firstWave = await Promise.all(
			Array.from({ length: 20 }, () => loadThumbnailSources("/effects/test-transient.jpg")),
		);
		expect(firstWave.every((r) => r === null)).toBe(true);
		expect(srcAssignments).toBe(1);
		expect(getThumbnailSourceCacheStats().pendingCount).toBe(0);

		// Restore asset -> next request triggers load #2 and succeeds
		failNext = false;
		const recovered = await loadThumbnailSources("/effects/test-transient.jpg");
		expect(recovered).not.toBeNull();
		expect(srcAssignments).toBe(2);
		expect(getThumbnailSourceCacheStats().pendingCount).toBe(0);

		// Revisit uses decoded cache (no 3rd load)
		const cached = await loadThumbnailSources("/effects/test-transient.jpg");
		expect(cached).toBe(recovered);
		expect(srcAssignments).toBe(2);
	});

	test("canvas creation failure settles cleanly with null and empties pending map", async () => {
		class ThrowingOffscreenCanvas {
			constructor() {
				throw new Error("OffscreenCanvas unavailable");
			}
		}
		class OkImage {
			naturalWidth = 192;
			naturalHeight = 192;
			onload: (() => void) | null = null;
			onerror: (() => void) | null = null;
			set src(_value: string) {
				queueMicrotask(() => this.onload?.());
			}
		}
		globalThis.Image = OkImage as unknown as typeof Image;
		globalThis.OffscreenCanvas = ThrowingOffscreenCanvas as unknown as typeof OffscreenCanvas;

		const result = await loadThumbnailSources("/effects/canvas-fail.jpg");
		expect(result).toBeNull();
		expect(getThumbnailSourceCacheStats().pendingCount).toBe(0);
	});
});

describe("PERF-09: protect live before-and-after wipes during bitmap eviction", () => {
	test("100 enter, pressure and exit cycles record zero closed draws, zero double closes, and exact close parity", () => {
		const bitmaps = makeBitmapFactory();
		const cache = new StillBitmapCache(() => 2);

		for (let cycle = 0; cycle < 100; cycle++) {
			const key = `wipe:tile:${cycle % 4}`;
			let lease = cache.acquire(key) ?? cache.putAndAcquire(key, bitmaps.create());

			// Draw mid-wipe before pressure
			(lease.bitmap as TrackedBitmap).simulateDraw();

			// Dispatch memory pressure while wipe is active!
			cache.clearOnPressure();

			// Bitmap is retired, yet MUST remain open while leased (zero draws on closed bitmaps!)
			expect(lease.isRetired()).toBe(true);
			expect(lease.isClosed()).toBe(false);
			(lease.bitmap as TrackedBitmap).simulateDraw();

			// Active wipe notices retirement, releases lease (closing retired bitmap once), and requests replacement
			lease.release();
			expect(lease.isClosed()).toBe(true);
			// Calling release again is idempotent (no double close!)
			lease.release();

			// Replacement bitmap for continued hover
			lease = cache.putAndAcquire(key, bitmaps.create());
			(lease.bitmap as TrackedBitmap).simulateDraw();

			// Trigger LRU eviction by inserting 3 other tiles while this wipe still holds its lease
			cache.put("other:a", bitmaps.create());
			cache.put("other:b", bitmaps.create());
			cache.put("other:c", bitmaps.create());
			expect(lease.isRetired()).toBe(true);
			expect(lease.isClosed()).toBe(false);
			(lease.bitmap as TrackedBitmap).simulateDraw();

			// Pointer exits wipe
			lease.release();
		}

		// Final pressure after unmount -> EVERY created bitmap has a matching single close
		cache.clearOnPressure();
		const s = bitmaps.stats();
		expect(s.closedDraws).toBe(0);
		expect(s.doubleCloses).toBe(0);
		expect(s.closedCount).toBe(s.createdCount);
		expect(cache.getStats().retiredLeasedCount).toBe(0);
	});

	test("duplicate renders and late abandoned renders close unused bitmaps exactly once", async () => {
		const bitmaps = makeBitmapFactory();
		const fakeClock = makeFakeClock();
		const cache = new StillBitmapCache(() => 10);
		const dispatcher = new StillThumbnailDispatcher(cache, fakeClock.clock);

		// Duplicate put closes the redundant duplicate bitmap once
		const first = bitmaps.create();
		const duplicate = bitmaps.create();
		cache.put("dup:key", first);
		cache.put("dup:key", duplicate);
		expect(duplicate.closed).toBe(true);
		expect(first.closed).toBe(false);

		// Late render resolving after subscriber unmounted closes the unused bitmap once
		let resolveLate!: (bmp: ImageBitmap | null) => void;
		const unsub = dispatcher.subscribe({
			key: "late:key",
			priority: "visible",
			render: () => new Promise<ImageBitmap | null>((r) => { resolveLate = r; }),
			onBitmap: () => {
				throw new Error("Must not paint unmounted subscriber");
			},
		});
		await fakeClock.pumpFrame();
		unsub();
		const lateBmp = bitmaps.create();
		resolveLate(lateBmp);
		await Promise.resolve();
		await Promise.resolve();
		expect(lateBmp.closed).toBe(true);

		cache.clearOnPressure();
		const s = bitmaps.stats();
		expect(s.doubleCloses).toBe(0);
		expect(s.closedCount).toBe(s.createdCount);
	});
});
