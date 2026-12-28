// The release at the window's left edge (clientX 0) is a real position, not a missing one: the last move may lie
// right of it, and a rate-stretch must commit the speed for the release's own x. clientX 0 is falsy, so a truthiness
// check there loses the release and commits the earlier move (or nothing).
import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { RateStretchController } from "@/timeline/retime/stretch-controller";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import { mediaTime } from "@/wasm";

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

function fire(type: string, clientX: number, buttons=type==="mouseup"?0:1) {
	for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX, clientY: 10, buttons, isTrusted: true });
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

function setup({ follower = false, linkage = true, locked = false } = {}) {
	const element = clip();
	const nextClip = { ...element, id: "b", startTime: 4 * S };
	const still = { ...element, id: "still", name: "Photo", type: "image", startTime: 5 * S, duration: S };
	const tracks = {
		overlay: follower ? [{ id: "above", type: "video", name: "Above", elements: [still], locked }] : [],
		main: { id: "main", type: "video", name: "Main", elements: follower ? [element, nextClip] : [element], muted: false, hidden: false, isMain: true },
		audio: [],
	} as unknown as SceneTracks;
	const committed: unknown[] = [];
	const selections: unknown[] = [];
	const previewed: Array<{ updates: Array<{ elementId: string; updates: Partial<TimelineElement> }> }> = [];
	const editor = {
		project: { getActiveOrNull: () => ({ metadata: { id: "fixture-project" }, settings: { fps: FPS } }), getSessionRevision: () => 1, subscribe: () => () => {} },
		scenes: { getActiveSceneOrNull: () => ({ id: "fixture-scene", tracks }), getActiveScene: () => ({ id: "fixture-scene", tracks }), subscribe: () => () => {} },
		command: { isRippleEnabled: follower, linkage: { enabled: linkage, kinds: ["overlay"] } },
		timeline: {
			discardPreview: () => {},
			previewElements: (input: (typeof previewed)[number]) => previewed.push(input),
			updateElements: (input: unknown) => committed.push(input),
		},
	} as unknown as EditorCore;
	const host = { editor, getZoomLevel: () => 1, getScrollLeft: () => 0, isSnapping: () => false, selectOnClick: (...args: unknown[]) => selections.push(args) };
	const controller = new RateStretchControllerClass({ current: host });
	return { controller, element, track: tracks.main, committed, previewed, selections };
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

test("a rate stretch shows an unlocked linked overlay following the magnetic clip before release", () => {
	const previous = global.document;
	global.document = fakeDocument;
	listeners.clear();
	try {
		for (const [linkage, locked] of [[true, false], [false, false], [true, true]]) {
			const { controller, element, track, committed, previewed } = setup({ follower: true, linkage, locked });
			expect(controller.start({
				event: { button: 0, clientX: 100, metaKey: false, shiftKey: false, stopPropagation() {}, preventDefault() {} } as never,
				element, track, side: "right",
			})).toBe(true);
			fire("mousemove", 150);
			const updates = previewed[0]?.updates;
			expect(updates?.find(({ elementId }) => elementId === "b")?.updates.startTime).toBe(mediaTime({ ticks: 5 * S }));
			expect(updates?.find(({ elementId }) => elementId === "still")?.updates.startTime).toBe(linkage && !locked ? mediaTime({ ticks: 6 * S }) : undefined);
			fire("mousemove", 150.2);
			expect(previewed).toHaveLength(1);
			expect(committed).toHaveLength(0);
			fire("mouseup", 150.2);
			expect(committed).toHaveLength(1);
		}
	} finally {
		if (hadDocument) global.document = previous;
		else delete global.document;
	}
});

test("rate stretch survives secondary release and commits only when the primary is released", () => {
	const previous = global.document;
	global.document = fakeDocument; listeners.clear();
	const {controller,element,track,committed}=setup();
	try {
		expect(controller.start({event:{button:0,clientX:100,stopPropagation(){},preventDefault(){}} as never,element,track,side:"right"})).toBe(true);
		fire("mousemove",80);fire("mouseup",80,1);
		expect(controller.isActive).toBe(true);
		expect(committed).toHaveLength(0);
		fire("mousemove",75);fire("mouseup",0);
		expect(committed).toHaveLength(1);
		expect(controller.isActive).toBe(false);
	} finally {controller.destroy();global.document=previous;}
});
test("rate stretch edge respects Ctrl-click including Ctrl+Shift without range", () => {
	const previous = global.document;
	global.document = fakeDocument;
	try{
		for(const shiftKey of [false,true]){
			listeners.clear();
			const {controller,element,track,selections,committed}=setup();
			try {
				expect(controller.start({event:{button:0,clientX:100,ctrlKey:true,metaKey:false,shiftKey,stopPropagation(){},preventDefault(){}} as never,element,track,side:"right"})).toBe(true);
				fire("mouseup",100);
				expect(selections).toEqual([[{trackId:"main",elementId:"a"},true,false]]);
				expect(committed).toHaveLength(0);
			}finally{controller.destroy();}
		}
	}finally{global.document=previous;}
});
