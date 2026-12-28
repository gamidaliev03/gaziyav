import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SnapPoint } from "@/timeline/snapping";
import type { SceneTracks } from "@/timeline/types";

let ResizeController: typeof import("@/timeline/controllers/resize-controller").ResizeController;
let wasmMod: typeof import("@/wasm");

const listeners = new Map<string, Set<(e: unknown) => void>>();
const fakeDocument = {
	addEventListener: (type: string, fn: (e: unknown) => void) =>
		(listeners.get(type) ?? listeners.set(type, new Set()).get(type))?.add(fn),
	removeEventListener: (type: string, fn: (e: unknown) => void) =>
		listeners.get(type)?.delete(fn),
};

// Each controller test gets its own document. Restore the original object, rather than overwriting its
// methods: other timeline suites use EventTarget.dispatchEvent and must not inherit this stand-in.
const documentScope = globalThis as unknown as { document?: unknown };
let previousDocument: unknown;
let hadDocument = false;
beforeAll(async () => {
	await installOpenCutWasm();
	wasmMod = await import("@/wasm");
	({ ResizeController } = await import("@/timeline/controllers/resize-controller"));
	hadDocument = "document" in documentScope;
	previousDocument = documentScope.document;
	documentScope.document = fakeDocument;
});
afterAll(() => {
	listeners.clear();
	if (hadDocument) documentScope.document = previousDocument;
	else delete documentScope.document;
});

const T = 120_000;
const FPS_25 = { numerator: 25, denominator: 1 };
const sec = (s: number) => wasmMod.mediaTime({ ticks: Math.round(s * T) });

const fireMouse = (type: "mousemove" | "mouseup", clientX: number, shiftKey = false) => {
	for (const fn of [...(listeners.get(type) ?? [])]) {
		fn({
			clientX,
			clientY: 10,
			shiftKey,
			buttons: type === "mouseup" ? 0 : 1,
			isTrusted: true,
		});
	}
};

const fireKey = (type: "keydown" | "keyup", key: string) => {
	for (const fn of [...(listeners.get(type) ?? [])]) {
		fn({ type, key });
	}
};

const fireScroll = () => {
	for (const fn of [...(listeners.get("scroll") ?? [])]) {
		fn({ type: "scroll" });
	}
};

function makeClip({
	id,
	startSec,
	durSec,
	sourceDurSec,
	trimStartSec = 0,
}: {
	id: string;
	startSec: number;
	durSec: number;
	sourceDurSec: number;
	trimStartSec?: number;
}) {
	return {
		id,
		type: "video",
		name: id,
		mediaId: `m-${id}`,
		startTime: sec(startSec),
		duration: sec(durSec),
		trimStart: sec(trimStartSec),
		trimEnd: sec(Math.max(0, sourceDurSec - trimStartSec - durSec)),
		sourceDuration: sec(sourceDurSec),
		muted: false,
		hidden: false,
		params: { opacity: 1 },
	} as never;
}

describe("EDIT-16: trim snap guides only advertise achievable endpoints", () => {
	test("100 px/s view: clip at 2.000s source limit never advertises snap to unreachable playhead at 2.080s, latches reachable target within 10px, and clears on cancel", () => {
		let playhead = sec(2.08);
		let shiftHeld = false;
		let scrollLeft = 0;
		let zoomLevel = 2; // BASE_TIMELINE_PIXELS_PER_SECOND (50) * 2 = 100 px/s
		const snapHistory: Array<SnapPoint | null> = [];
		let activeSnap: SnapPoint | null = null;
		let latestPreview: Array<{ elementId: string; patch: { duration: number; startTime: number } }> = [];
		const committed: Array<Array<{ elementId: string; patch: { duration: number; startTime: number } }>> = [];

		const sceneTracks = (): SceneTracks =>
			({
				overlay: [],
				audio: [],
				main: {
					id: "main",
					type: "video",
					name: "Main",
					elements: [makeClip({ id: "a", startSec: 0, durSec: 2, sourceDurSec: 2 })],
					muted: false,
					hidden: false,
				},
			}) as never;

		const configRef = {
			get current() {
				return {
					zoomLevel,
					snappingEnabled: true,
					isShiftHeld: () => shiftHeld,
					getSceneTracks: sceneTracks,
					getCurrentPlayheadTime: () => playhead,
					getActiveProjectFps: () => FPS_25,
					getScrollLeft: () => scrollLeft,
					getRippleTrackId: () => null,
					selectedElements: [],
					discardPreview: () => {},
					previewElements: (updates: never[]) => {
						latestPreview = updates;
					},
					commitElements: (updates: never[]) => {
						committed.push(updates);
					},
					onSnapPointChange: (sp: SnapPoint | null) => {
						activeSnap = sp;
						snapHistory.push(sp);
					},
				};
			},
		};

		const controller = new ResizeController({ configRef: configRef as never });
		const t = sceneTracks();
		controller.onResizeStart({
			event: {
				clientX: 200, // 2.000s at 100 px/s
				metaKey: false,
				shiftKey: false,
				stopPropagation() {},
				preventDefault() {},
			} as never,
			element: t.main.elements[0] as never,
			track: t.main,
			side: "right",
		});

		// Drag right to playhead at 2.080s (208 px — 8 px past 2.000s, inside 10 px threshold):
		// Clip is already at its 2.000s source limit, so 2.080s is UNREACHABLE -> activeSnap MUST stay null!
		fireMouse("mousemove", 208);
		expect(activeSnap).toBeNull();
		expect(snapHistory.every((sp) => sp === null)).toBe(true);
		expect(latestPreview[0].patch.duration).toBe(sec(2));

		// Move playhead to reachable 1.800s (180 px). Drag to 190 px (exactly 10 CSS pixels away -> within 10 px threshold!)
		playhead = sec(1.8);
		fireMouse("mousemove", 190);
		const readActiveSnap = (): SnapPoint | null => activeSnap;
		expect(readActiveSnap()).not.toBeNull();
		expect(readActiveSnap()?.time).toBe(sec(1.8));
		expect(latestPreview[0].patch.duration).toBe(sec(1.8));

		// Hold Shift while stationary: snapping bypassed immediately, guide clears!
		shiftHeld = true;
		fireKey("keydown", "Shift");
		expect(readActiveSnap()).toBeNull();
		// At 190 px (delta = -10 px = -0.100s -> 1.900s, frame-aligned at 25 fps: 1.88s or 1.92s -> 1.92s = 48 frames)
		expect(latestPreview[0].patch.duration).not.toBe(sec(1.8));

		// Release Shift while stationary: snap latches back to 1.800s!
		shiftHeld = false;
		fireKey("keyup", "Shift");
		expect(readActiveSnap()?.time).toBe(sec(1.8));
		expect(latestPreview[0].patch.duration).toBe(sec(1.8));

		// Cancel gesture: leaves no guide and commits nothing
		controller.cancel();
		expect(activeSnap).toBeNull();
		expect(committed).toHaveLength(0);
		void zoomLevel;
	});

	test("group resize with a second member at its bound blocks unreachable snap guide; stationary scroll & Shift on release match preview within 1 tick across zoom changes", () => {
		const playhead = sec(2.08);
		let shiftHeld = false;
		let scrollLeft = 0;
		let zoomLevel = 2; // 100 px/s
		let activeSnap: SnapPoint | null = null;
		let latestPreview: Array<{ elementId: string; patch: { duration: number } }> = [];
		const committed: Array<Array<{ elementId: string; patch: { duration: number } }>> = [];

		// Member A has plenty of handle (source 5s), but Member B is capped at 2.000s (source 2s)!
		const sceneTracks = (): SceneTracks =>
			({
				overlay: [
					{
						id: "ov-1",
						type: "video",
						name: "Overlay 1",
						elements: [makeClip({ id: "b", startSec: 0, durSec: 2, sourceDurSec: 2 })],
						muted: false,
						hidden: false,
					},
				],
				audio: [],
				main: {
					id: "main",
					type: "video",
					name: "Main",
					elements: [makeClip({ id: "a", startSec: 0, durSec: 2, sourceDurSec: 5 })],
					muted: false,
					hidden: false,
				},
			}) as never;

		const configRef = {
			get current() {
				return {
					zoomLevel,
					snappingEnabled: true,
					isShiftHeld: () => shiftHeld,
					getSceneTracks: sceneTracks,
					getCurrentPlayheadTime: () => playhead,
					getActiveProjectFps: () => FPS_25,
					getScrollLeft: () => scrollLeft,
					getRippleTrackId: () => null,
					selectedElements: [
						{ trackId: "main", elementId: "a" },
						{ trackId: "ov-1", elementId: "b" },
					],
					discardPreview: () => {},
					previewElements: (updates: never[]) => {
						latestPreview = updates;
					},
					commitElements: (updates: never[]) => {
						committed.push(updates);
					},
					onSnapPointChange: (sp: SnapPoint | null) => {
						activeSnap = sp;
					},
				};
			},
		};

		const controller = new ResizeController({ configRef: configRef as never });
		const t = sceneTracks();
		controller.onResizeStart({
			event: {
				clientX: 200,
				metaKey: false,
				shiftKey: false,
				stopPropagation() {},
				preventDefault() {},
			} as never,
			element: t.main.elements[0] as never,
			track: t.main,
			side: "right",
		});

		// Drag Member A toward playhead at 2.080s: Member B caps group maxDeltaTime at 0 -> guide MUST NOT show!
		fireMouse("mousemove", 208);
		expect(activeSnap).toBeNull();
		expect(latestPreview.find((u) => u.elementId === "a")?.patch.duration).toBe(sec(2));
		expect(latestPreview.find((u) => u.elementId === "b")?.patch.duration).toBe(sec(2));

		// Drag left to 160 px (-40 px = -0.400s -> 1.600s), then change zoom & scrollLeft while pointer stays at 160 px!
		fireMouse("mousemove", 160);
		expect(latestPreview.find((u) => u.elementId === "a")?.patch.duration).toBe(sec(1.6));

		zoomLevel = 4; // 200 px/s
		scrollLeft = -20; // -40 - 20 = -60 px at 200 px/s = -0.300s -> 1.700s -> rounded to 25fps frame (42.5 frames -> 43 frames = 1.720s)
		fireScroll();
		const previewDurationAfterScroll = latestPreview.find((u) => u.elementId === "a")!.patch.duration;

		// Release at the EXACT SAME clientX (160) with Shift toggled: commit agrees with preview within <= 1 tick
		shiftHeld = true;
		fireMouse("mouseup", 160, true);
		expect(committed).toHaveLength(1);
		const committedDuration = committed[0].find((u) => u.elementId === "a")!.patch.duration;
		expect(Math.abs(committedDuration - previewDurationAfterScroll)).toBeLessThanOrEqual(1);
		expect(activeSnap).toBeNull();
	});
});
