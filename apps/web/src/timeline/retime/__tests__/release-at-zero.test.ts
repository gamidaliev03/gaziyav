// The release at the window's left edge (clientX 0) is a real position, not a missing one: the last move may lie
// right of it, and a rate-stretch must commit the speed for the release's own x. clientX 0 is falsy, so a truthiness
// check there loses the release and commits the earlier move (or nothing).
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { RateStretchController } from "@/timeline/retime/stretch-controller";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let RateStretchControllerClass: typeof import("@/timeline/retime/stretch-controller").RateStretchController;
beforeAll(async () => {
	await installOpenCutWasm();
	({ RateStretchController: RateStretchControllerClass } = await import("@/timeline/retime/stretch-controller"));
});

const T = 120000;
const S = T;
const FPS = { numerator: 25, denominator: 1 };

// the controller listens on the document: a stand-in with a documentElement (it marks data-rate-drag there)
const listeners = new Map<string, Set<(event: unknown) => void>>();
const fakeDocument = {
	addEventListener: (type: string, fn: (event: unknown) => void) => {
		const set = listeners.get(type) ?? new Set();
		set.add(fn);
		listeners.set(type, set);
	},
	removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
	documentElement: { setAttribute: () => {}, removeAttribute: () => {}, toggleAttribute: () => {} },
};
const global = globalThis as unknown as { document?: unknown };
const hadDocument = "document" in global;
const oldDocument = global.document;

function fire(type: string, clientX: number) {
	for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX, clientY: 10, buttons: type === "mouseup" ? 0 : 1 });
}

function clip(): TimelineElement {
	return {
		id: "a",
		name: "a",
		type: "video",
		mediaId: "m",
		startTime: 0,
		duration: 4 * S,
		trimStart: 0,
		trimEnd: 0,
		sourceDuration: 4 * S,
		params: {},
	} as unknown as TimelineElement;
}

function setup() {
	const element = clip();
	const tracks = { overlay: [], main: { id: "main", type: "video", name: "Main", elements: [element], muted: false, hidden: false, isMain: true }, audio: [] } as unknown as SceneTracks;
	const committed: unknown[] = [];
	const previewed: unknown[] = [];
	const editor = {
		project: { getActiveOrNull: () => ({ settings: { fps: FPS } }) },
		scenes: { getActiveSceneOrNull: () => ({ tracks }), getActiveScene: () => ({ tracks }) },
		command: { isRippleEnabled: false },
		timeline: {
			discardPreview: () => {},
			previewElements: (input: unknown) => previewed.push(input),
			updateElements: (input: unknown) => committed.push(input),
		},
	} as unknown as EditorCore;
	const host = { editor, getZoomLevel: () => 1, getScrollLeft: () => 0, isSnapping: () => false };
	const controller = new RateStretchControllerClass({ current: host });
	return { controller, element, committed, previewed };
}

describe("the rate stretch commits the release at clientX 0", () => {
	test("press, one move, release at the window's left edge: the release's position wins", () => {
		const previous = global.document;
		global.document = fakeDocument;
		listeners.clear();
		try {
			const { controller, element, committed } = setup();
			expect(
				controller.start({
					event: { button: 0, clientX: 100, metaKey: false, shiftKey: false, stopPropagation() {}, preventDefault() {} } as never,
					element,
					track: { id: "main", type: "video", name: "Main", elements: [] } as never,
					side: "right",
				}),
			).toBe(true);
			fire("mousemove", 50);
			fire("mouseup", 0);
			// 100 px / 50 px a second = 2 s shorter: the release at 0 is used, not the move at 50
			const updates = (committed[0] as { updates: Array<{ elementId: string; patch: { duration: number } }> }).updates;
			expect(updates[0]?.elementId).toBe("a");
			expect(Number(updates[0]?.patch.duration ?? 0)).toBeLessThan(2 * S);
		} finally {
			if (hadDocument) global.document = previous;
			else delete global.document;
		}
	});
});
