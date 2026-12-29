/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- DOM pointer stand-ins, real core managers */
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { LaneScale } from "../geometry";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let drag: typeof import("../drag");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	drag = await import("../drag");
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000, FPS = { numerator: 25, denominator: 1 };
const clip = (id: string, value = .25) => ({
	id, name: id, type: "video", mediaId: "source", startTime: 0, duration: 5 * S, trimStart: 0, trimEnd: 0, sourceDuration: 5 * S, params: { opacity: 1 },
	animations: { opacity: { keys: [{ id: "key-1", time: S, value, segmentToNext: "linear", tangentMode: "auto" }, { id: "key-2", time: 2 * S, value: .75, segmentToNext: "linear", tangentMode: "auto" }] } },
}) as unknown as TimelineElement;
const scale: LaneScale = { kind: "range", min: 0, max: 1, floor: 0, ceiling: 1, fitted: false };
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = {
	editor: Editor;
	aId: string;
	bId: string;
	aTracks: SceneTracks;
	bTracks: SceneTracks;
	fire: (type: string, x: number, y?: number, fine?: boolean) => void;
	scroll: (left: number) => void;
	scrollListeners: Map<string, Set<(event: unknown) => void>>;
	listeners: Map<string, Set<(event: unknown) => void>>;
	ends: () => number;
	clicks: () => number;
	getTracks: (id: string) => SceneTracks | undefined;
};
async function withDrag(run: (f: Fixture) => Promise<void>, { pending = false, copy = false, axis, initialFine = false }: { pending?: boolean; copy?: boolean; axis?: "time" | "value"; initialFine?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	const element = clip("picture");
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [element] } } as SceneTracks;
	b.tracks = { ...b.tracks, main: { ...b.tracks.main, id: a.tracks.main.id, elements: [clip("picture", .45)] } } as SceneTracks;
	const project = { metadata: { id: "lane-drag-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const win = {
		setTimeout, clearTimeout,
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set(); set.add(fn); listeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
	};
	const scrollListeners = new Map<string, Set<(event: unknown) => void>>();
	const scroller = {
		scrollLeft: 100,
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = scrollListeners.get(type) ?? new Set(); set.add(fn); scrollListeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { scrollListeners.get(type)?.delete(fn); },
	};
	const scroll = (left: number) => { scroller.scrollLeft = left; for (const fn of [...(scrollListeners.get("scroll") ?? [])]) fn({}); };
	const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window"), oldDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fire = (type: string, x: number, y = 50, fine = false) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ pointerId: 1, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, button: 0, isTrusted: true, shiftKey: fine, altKey: copy, preventDefault() {} }); };
	let endCount = 0, clickCount = 0;
	const getTracks = (id: string) => editor.scenes.getScenes().find(s => s.id === id)?.tracks;
	try {
		Object.defineProperty(globalThis, "window", { configurable: true, value: win });
		// The drag tip is purely cosmetic; skip it, track actual preview/commands through real editor.
		Object.defineProperty(globalThis, "document", { configurable: true, value: undefined });
		const key1 = { propertyPath: "opacity", keyframeId: "key-1" } as const;
		const spec = {
			trackId: a.tracks.main.id, element, keys: [key1, { propertyPath: "opacity", keyframeId: "key-2" }], grabbed: key1,
			pointerId: 1, startX: 100, startY: 50, pps: 50, copy, scaleOf: () => scale,
			axis, scrollContainer: scroller as unknown as HTMLElement, initialFine,
			onClick: () => { clickCount++; }, onEnd: () => { endCount++; },
		};
		drag.startKeyDrag(spec);

		if (!pending) {
			fire("pointermove", axis === "value" ? 100 : 130, axis === "value" ? 20 : 50);
			expect(editor.timeline.getPreviewTracks()).not.toEqual(a.tracks);
			expect(editor.scenes.getActiveScene().tracks).toEqual(a.tracks);
			expect(editor.command.depth()).toBe(0);
		}
		await run({ editor, aId: a.id, bId: b.id, aTracks: a.tracks, bTracks: b.tracks, fire, scroll, listeners, scrollListeners, ends: () => endCount, clicks: () => clickCount, getTracks });
	} finally {
		cancelInteraction();
		editor.audio.dispose();
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
		if (oldDoc) Object.defineProperty(globalThis, "document", oldDoc); else Reflect.deleteProperty(globalThis, "document");
	}
}

function readPreview(editor: Editor): SceneTracks {
	const tracks = editor.timeline.getPreviewTracks();
	if (!tracks) throw new Error("Expected the active synthetic timeline");
	return tracks;
}
function keyData(tracks: SceneTracks | undefined) {
	const data = tracks?.main.elements[0].animations?.opacity as { keys: Array<{ id: string; time: number; value: number }> };
	return data.keys.map(({ id, time, value }) => ({ id, time, value }));
}
const times = (tracks: SceneTracks | undefined) => keyData(tracks).map(k => k.time);
test("expanded key group moves in the content on horizontal scroll with a stationary held pointer; preview equals saved", async () => {
	await withDrag(async ({ editor, scroll, fire, aTracks, ends, scrollListeners }) => {
		expect(times(readPreview(editor))).toEqual([1.6*S,2.6*S]);
		scroll(150);
		const held = readPreview(editor);
		fire("pointerup",130);
		expect({ preview: times(held), committed: times(editor.scenes.getActiveScene().tracks), depth: editor.command.depth(), ends: ends(), listeners: scrollListeners.get("scroll")?.size ?? 0 }).toEqual({ preview: [2.6*S,3.6*S], committed: [2.6*S,3.6*S], depth: 1, ends: 1, listeners: 0 });
		expect(editor.scenes.getActiveScene().tracks).toEqual(held);
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});
test("scroll-only horizontal movement chooses time axis, not value or click", async () => {
	await withDrag(async ({ editor, scroll, fire, aTracks, clicks }) => {
		scroll(120);
		const held = readPreview(editor);
		fire("pointerup",100);
		expect({ preview: times(held), committed: times(editor.scenes.getActiveScene().tracks), depth: editor.command.depth(), clicks: clicks() }).toEqual({ preview: [1.4*S,2.4*S], committed: [1.4*S,2.4*S], depth: 1, clicks: 0 });
		expect(keyData(held).map(k=>k.value)).toEqual([.25,.75]);
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	}, { pending: true });
});
test("scroll left and a later primary release both contribute to final snapped time", async () => {
	await withDrag(async ({ editor, scroll, fire, aTracks }) => {
		scroll(90); const held = readPreview(editor);
		fire("pointerup",140);
		expect({ preview:times(held), committed:times(editor.scenes.getActiveScene().tracks),depth:editor.command.depth() }).toEqual({ preview:[1.4*S,2.4*S], committed:[1.6*S,2.6*S],depth:1 });
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});
test("forced volume-line value axis ignores horizontal scroll alone, existing real vertical movement still applies once", async () => {
	await withDrag(async ({ editor, scroll, fire, aTracks, clicks }) => {
		scroll(150); expect(readPreview(editor)).toEqual(aTracks);
		fire("pointermove",100,20); const held=readPreview(editor);
		expect(held).not.toEqual(aTracks); expect(times(held)).toEqual([S,2*S]);
		scroll(170); expect(readPreview(editor)).toEqual(held);
		fire("pointerup",100,20); expect(editor.scenes.getActiveScene().tracks).toEqual(held); expect(editor.command.depth()).toBe(1); expect(clicks()).toBe(0);
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	}, { pending: true, axis:"value" });
});
test("Shift-free scroll keeps precise tick time before same-coordinate release", async () => {
	await withDrag(async ({ editor, scroll, fire, aTracks }) => {
		scroll(13+100); const held=readPreview(editor);
		fire("pointerup",100,50,true);
		expect({ preview:times(held),committed:times(editor.scenes.getActiveScene().tracks),depth:editor.command.depth() }).toEqual({preview:[1.26*S,2.26*S],committed:[1.26*S,2.26*S],depth:1});
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	},{pending:true,initialFine:true});
});
test("Alt-copy on horizontal scroll preserves original keys and uses preview copy IDs on release", async () => {
	await withDrag(async ({ editor,scroll,fire,aTracks }) => {
		scroll(120); const held=readPreview(editor);
		fire("pointerup",100);
		const committed=editor.scenes.getActiveScene().tracks;
		expect(times(held)).toEqual([S,1.4*S,2*S,2.4*S]); expect(committed).toEqual(held); expect(editor.command.depth()).toBe(1);
		expect(keyData(committed).filter(k=>["key-1","key-2"].includes(k.id))).toEqual(keyData(aTracks));
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	},{pending:true,copy:true});
});
test("scene change cleans the exact scroll/pointer listeners then stale input cannot edit either scene", async () => {
	await withDrag(async ({ editor,scroll,fire,aTracks,bTracks,aId,bId,getTracks,ends,scrollListeners }) => {
		await editor.scenes.switchToScene({sceneId:bId});
		scroll(160);fire("pointerup",100);
		expect({ a:getTracks(aId),b:getTracks(bId),ends:ends(),depth:editor.command.depth(),listeners:scrollListeners.get("scroll")?.size??0 }).toEqual({a:aTracks,b:bTracks,ends:1,depth:0,listeners:0});
	});
});
