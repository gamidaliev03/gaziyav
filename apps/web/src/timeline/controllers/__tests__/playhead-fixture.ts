/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- stand-ins for the browser's window, ruler and event signatures */
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { PlayheadConfig } from "../playhead-controller";
import type { MediaTime } from "@/wasm";

export const t = (seconds: number) => Math.round(seconds * 120_000) as MediaTime;

export function press(clientX: number, button = 0) {
	return { button, clientX, preventDefault() {}, stopPropagation() {} } as unknown as ReactMouseEvent;
}

export function finger(clientX: number) {
	return {
		...press(clientX),
		pointerType: "touch",
		isPrimary: true,
		pointerId: 7,
		currentTarget: { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 45, right: 55 }) },
	} as unknown as ReactPointerEvent;
}

export async function scrubFixture() {
	await installOpenCutWasm();
	const { PlayheadController } = await import("../playhead-controller");
	const { isPointerSeek } = await import("@/timeline/pointer-seek");
	const { cancelInteraction } = await import("@/editor/cancel-interaction");
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const global = globalThis as unknown as { window?: unknown };
	const hadWindow = "window" in global;
	const oldWindow = global.window;
	global.window = {
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set();
			set.add(fn);
			listeners.set(type, set);
		},
		removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
	};

	const seeks: number[] = [];
	const views: number[] = [];
	const scrubbing: boolean[] = [];
	const pointerFlags: boolean[] = [];
	const ruler = { left: 0 };
	const config: PlayheadConfig = {
		zoomLevel: 1, // 50 px/s
		duration: t(20),
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
		getCurrentTime: () => t(1),
		isSnappingEnabled: () => false,
		isShiftHeld: () => false,
		getIsPlaying: () => false,
		getRulerEl: () => ({ getBoundingClientRect: () => ruler }) as HTMLDivElement,
		getRulerScrollEl: () => null,
		getTracksScrollEl: () => null,
		getPlayheadEl: () => null,
		getSceneTracks: () => ({
			overlay: [], audio: [],
			main: { type: "video", id: "main", name: "Main", elements: [], hidden: false, muted: false },
		}),
		getSceneBookmarks: () => [],
		seek(time) {
			seeks.push(time);
			pointerFlags.push(isPointerSeek());
		},
		setScrubbing: (active) => scrubbing.push(active),
		setTimelineViewState: ({ playheadTime }) => views.push(playheadTime),
	};
	const controller = new PlayheadController({ configRef: { current: config } });
	return {
		config, controller, seeks, views, scrubbing, ruler, cancelInteraction, pointerFlags, isPointerSeek,
		hasListeners: () => [...listeners.values()].some((set) => set.size > 0),
		fire(type: string, clientX: number, pointerId?: number) {
			for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX, pointerId });
		},
		restore() {
			controller.destroy();
			if (hadWindow) global.window = oldWindow;
			else delete global.window;
		},
	};
}
