/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- small DOM/event stand-ins, as in the existing controller tests */
import { beforeAll, expect, test } from "bun:test";
import type { MouseEvent as ReactMouseEvent } from "react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaTime } from "@/wasm";

let PlayheadController: typeof import("@/timeline/controllers/playhead-controller").PlayheadController;
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;

beforeAll(async () => {
	await installOpenCutWasm();
	({ PlayheadController } = await import("@/timeline/controllers/playhead-controller"));
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
});

const T = 120000;
const t = (seconds: number) => Math.round(seconds * T) as MediaTime;

test("Esc cancels a playhead drag, restores its start time and releases scrubbing", () => {
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const fakeWindow = {
		addEventListener: (type: string, fn: (event: unknown) => void) => {
			const set = listeners.get(type) ?? new Set();
			set.add(fn);
			listeners.set(type, set);
		},
		removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
	};
	const global = globalThis as unknown as { window?: unknown };
	const hadWindow = "window" in global;
	const oldWindow = global.window;
	global.window = fakeWindow;
	const seeks: number[] = [];
	const scrubbing: boolean[] = [];
	let controller: InstanceType<typeof PlayheadController> | null = null;
	try {
		controller = new PlayheadController({
			configRef: {
				current: {
					zoomLevel: 1,
					duration: t(20),
					getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
					getCurrentTime: () => t(1),
					isSnappingEnabled: () => false,
					isShiftHeld: () => false,
					getIsPlaying: () => false,
					getRulerEl: () => ({ getBoundingClientRect: () => ({ left: 0 }) }) as HTMLDivElement,
					getRulerScrollEl: () => null,
					getTracksScrollEl: () => null,
					getPlayheadEl: () => null,
					getSceneTracks: () => ({ overlay: [], main: { elements: [] }, audio: [] }) as never,
					getSceneBookmarks: () => [],
					seek: (time: MediaTime) => seeks.push(time),
					setScrubbing: (active: boolean) => scrubbing.push(active),
					setTimelineViewState: () => {},
				} as never,
			},
		});
		controller.onPlayheadMouseDown({ button: 0, clientX: 150, preventDefault() {}, stopPropagation() {} } as unknown as ReactMouseEvent);
		expect(seeks).toEqual([t(3)]);
		expect(scrubbing).toEqual([true]);
		expect(controller.isActive).toBe(true);

		expect(cancelInteraction()).toBe(true);
		expect(seeks).toEqual([t(3), t(1)]);
		expect(scrubbing).toEqual([true, false]);
		expect(controller.isActive).toBe(false);
		expect(listeners.get("mousemove")?.size ?? 0).toBe(0);
		expect(listeners.get("mouseup")?.size ?? 0).toBe(0);
	} finally {
		controller?.destroy();
		if (hadWindow) global.window = oldWindow;
		else delete global.window;
	}
});

function fakeWindow() {
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const global = globalThis as unknown as { window?: unknown };
	const hadWindow = "window" in global;
	const oldWindow = global.window;
	global.window = {
		addEventListener: (type: string, fn: (event: unknown) => void) => {
			const set = listeners.get(type) ?? new Set();
			set.add(fn);
			listeners.set(type, set);
		},
		removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
	};
	return {
		listeners,
		fire(type: string, clientX: number, button = 0) {
			for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX, button });
		},
		restore() {
			if (hadWindow) global.window = oldWindow;
			else delete global.window;
		},
	};
}

function playheadConfig({ seeks, scrubbing = [], views = [] }: { seeks: number[]; scrubbing?: boolean[]; views?: number[] }) {
	return {
		zoomLevel: 1,
		duration: t(20),
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
		getCurrentTime: () => t(1),
		isSnappingEnabled: () => false,
		isShiftHeld: () => false,
		getIsPlaying: () => false,
		getRulerEl: () => ({ getBoundingClientRect: () => ({ left: 0 }) }) as HTMLDivElement,
		getRulerScrollEl: () => null,
		getTracksScrollEl: () => null,
		getPlayheadEl: () => null,
		getSceneTracks: () => ({ overlay: [], main: { elements: [] }, audio: [] }) as never,
		getSceneBookmarks: () => [],
		seek: (time: MediaTime) => seeks.push(time),
		setScrubbing: (active: boolean) => scrubbing.push(active),
		setTimelineViewState: ({ playheadTime }: { playheadTime: MediaTime }) => views.push(playheadTime),
	};
}

test("a right-click on the playhead does not seek or start a scrub", () => {
	const win = fakeWindow();
	const seeks: number[] = [];
	const scrubbing: boolean[] = [];
	let controller: InstanceType<typeof PlayheadController> | null = null;
	try {
		controller = new PlayheadController({ configRef: { current: playheadConfig({ seeks, scrubbing }) as never } });
		controller.onPlayheadMouseDown({ button: 2, clientX: 250, preventDefault() {}, stopPropagation() {} } as unknown as ReactMouseEvent);
		expect(seeks).toEqual([]);
		expect(scrubbing).toEqual([]);
		expect(controller.isActive).toBe(false);
		expect(win.listeners.get("mousemove")?.size ?? 0).toBe(0);
	} finally {
		controller?.destroy();
		win.restore();
	}
});

test("a playhead drag commits the release position when it is past the last move", () => {
	const win = fakeWindow();
	const seeks: number[] = [];
	const views: number[] = [];
	let controller: InstanceType<typeof PlayheadController> | null = null;
	try {
		controller = new PlayheadController({ configRef: { current: playheadConfig({ seeks, views }) as never } });
		controller.onPlayheadMouseDown({ button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} } as unknown as ReactMouseEvent);
		win.fire("mousemove", 150);
		win.fire("mouseup", 250);
		expect(seeks[seeks.length - 1]).toBe(t(5));
		expect(views).toEqual([t(5)]);
	} finally {
		controller?.destroy();
		win.restore();
	}
});

test("releasing the secondary button does not end a primary-button scrub", () => {
	const win = fakeWindow();
	const seeks: number[] = [], views: number[] = [];
	const controller = new PlayheadController({ configRef: { current: playheadConfig({ seeks, views }) as never } });
	try {
		controller.onPlayheadMouseDown({ button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} } as unknown as ReactMouseEvent);
		win.fire("mouseup", 150, 2);
		expect(controller.isActive).toBe(true);
		expect(views).toEqual([]);
		win.fire("mouseup", 250, 0);
		expect(controller.isActive).toBe(false);
		expect(views).toEqual([t(5)]);
	} finally {
		controller.destroy();
		win.restore();
	}
});
