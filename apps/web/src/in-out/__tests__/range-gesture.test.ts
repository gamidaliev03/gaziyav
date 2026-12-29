/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- real React component handlers, core/store and small DOM stand-ins */
import { beforeAll, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let range: typeof import("../range-overlay");
let store: typeof import("../store").useInOutStore;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	range = await import("../range-overlay");
	({ useInOutStore: store } = await import("../store"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000;
const t = (seconds: number) => Math.round(seconds * S) as MediaTime;
const clip = (id: string) => ({ id, name: id, type: "video", mediaId: "synthetic", startTime: 0, duration: t(6), trimStart: 0, trimEnd: 0, sourceDuration: t(6), params: {} }) as unknown as TimelineElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = {
	editor: Editor;
	bId: string;
	fire: (type: string, x: number, button?: number, buttons?: number) => void;
	press: (target: "body" | "in-handle" | "out-handle", x: number, button?: number) => void;
	listening: () => boolean;
	marks: () => (number | null)[];
};
type ElementProps = { ref: { current: unknown }; children: Array<{ props: { "data-testid": string; onMouseDown: (event: unknown) => void } }> };

async function withRange(run: (f: Fixture) => Promise<void>) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [clip("a")] } } as SceneTracks;
	b.tracks = { ...b.tracks, main: { ...b.tracks.main, elements: [clip("b")] } } as SceneTracks;
	const project = { metadata: { id: "range-gesture", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	store.getState().setRange({ start: t(1), end: t(3), projectId: project.metadata.id });
	const ssrInitial = store.getInitialState();
	const savedInitial = { ...ssrInitial };
	// Zustand's SSR selector uses getInitialState, so mirror the genuine fixture marks for mount only,
	// restoring the initial snapshot in finally. Mutations thereafter are real store actions.
	Object.assign(ssrInitial, store.getState());
	const rendered: { current: ReturnType<typeof range.InOutRangeOverlay> } = { current: null };
	function Harness() {
		rendered.current = range.InOutRangeOverlay({ pixelsPerSecond: 50 });
		return rendered.current;
	}
	renderToString(createElement(Harness));
	if (!rendered.current) throw new Error("Expected a real range overlay");
	const props = rendered.current.props as unknown as ElementProps;
	props.ref.current = { parentElement: { getBoundingClientRect: () => ({ left: 0 }) } };
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const hub = {
		addEventListener(type: string, fn: (event: unknown) => void) { const set = listeners.get(type) ?? new Set(); set.add(fn); listeners.set(type, set); },
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
	};
	const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const fire = (type: string, x: number, button = 0, buttons = type === "mouseup" ? 0 : 1) => {
		for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX: x, clientY: 0, button, buttons, isTrusted: true });
	};
	const press: Fixture["press"] = (target, x, button = 0) => {
		const child = props.children.find(c => c.props["data-testid"] === `in-out-${target}`);
		if (!child) throw new Error("Missing real gesture handler");
		child.props.onMouseDown({ button, clientX: x, clientY: 0, preventDefault() {}, stopPropagation() {} });
	};
	const marks = () => [store.getState().inPoint, store.getState().outPoint];
	const listening = () => (listeners.get("mousemove")?.size ?? 0) > 0;
	try {
		Object.defineProperty(globalThis, "window", { configurable: true, value: { ...hub, setTimeout, clearTimeout } });
		expect(marks()).toEqual([t(1), t(3)]);
		await run({ editor, bId: b.id, fire, press, marks, listening });
	} finally {
		fire("mouseup", 100);
		Object.assign(ssrInitial, savedInitial);
		store.getState().resetForTimeline(null);
		editor.audio.dispose();
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
	}
}
test("clearing I/O during held whole range drag ends old gesture; marks never resurrect", async () => {
	await withRange(async ({ press, fire, marks, listening }) => {
		press("body", 100); fire("mousemove", 125);
		expect(marks()).toEqual([t(1.5), t(3.5)]);
		store.getState().clear(); // same real action invoked by Option+X
		const detached = !listening();
		expect(marks()).toEqual([null, null]);
		fire("mousemove", 150); fire("mouseup", 150);
		expect({ detached, marks: marks() }).toEqual({ detached: true, marks: [null, null] });
	});
});
test("externally setting In while range body is held preserves the keyboard edit, not the captured range", async () => {
	await withRange(async ({ press, fire, marks, listening }) => {
		press("body", 100); fire("mousemove", 125);
		store.getState().setIn({ time: t(2.2), projectId: "range-gesture" });
		const detached = !listening(), expected = marks();
		fire("mousemove", 150); fire("mouseup", 150);
		expect({ detached, marks: marks() }).toEqual({ detached: true, marks: expected });
		expect(expected).toEqual([t(2.2), t(3.5)]);
	});
});
test("clearing Out during held In edge drag leaves raw Out null; no old edge may recreate it", async () => {
	await withRange(async ({ press, fire, marks, listening }) => {
		press("in-handle", 50); fire("mousemove", 75);
		expect(marks()).toEqual([t(1.5), t(3)]);
		store.getState().clearOut();
		const detached = !listening();
		fire("mousemove", 100); fire("mouseup", 100);
		expect({ detached, marks: marks() }).toEqual({ detached: true, marks: [t(1.5), null] });
	});
});
test("switching to another timeline detaches synchronously without touching its marks", async () => {
	await withRange(async ({ editor, bId, press, fire, marks, listening }) => {
		press("body", 100); fire("mousemove", 125);
		await editor.scenes.switchToScene({ sceneId: bId });
		const detached = !listening();
		store.getState().setRange({ start: t(.5), end: t(1), projectId: "range-gesture" });
		fire("mousemove", 150); fire("mouseup", 150);
		expect({ detached, marks: marks() }).toEqual({ detached: true, marks: [t(.5), t(1)] });
	});
});
test("secondary release cannot end a still-held primary range slide; release position is final", async () => {
	await withRange(async ({ press, fire, marks, listening }) => {
		press("body", 100); fire("mousemove", 125);
		fire("mouseup", 125, 1, 1);
		const held = listening();
		fire("mousemove", 140); fire("mouseup", 150, 0, 0);
		expect({ held, marks: marks(), detached: !listening() }).toEqual({ held: true, marks: [t(2), t(4)], detached: true });
	});
});
test("secondary release cannot end a still-held primary In edge; release coordinate wins", async () => {
	await withRange(async ({ press, fire, marks, listening }) => {
		press("in-handle", 50); fire("mousemove", 65);
		fire("mouseup", 65, 2, 1);
		const held = listening();
		fire("mousemove", 75); fire("mouseup", 85, 0, 0);
		expect({ held, marks: marks(), detached: !listening() }).toEqual({ held: true, marks: [t(1.7), t(3)], detached: true });
	});
});
test("right-button press on Out edge is not a range drag", async () => {
	await withRange(async ({ press, fire, marks, listening }) => {
		press("out-handle", 150, 2);
		const started = listening();
		fire("mousemove", 175, 0, 2); fire("mouseup", 175, 2, 0);
		expect({ started, marks: marks() }).toEqual({ started: false, marks: [t(1), t(3)] });
	});
});
test("ordinary own marks update does not cancel drag, and a plain range-body click still seeks without changing marks", async () => {
	await withRange(async ({ press, fire, marks, listening, editor }) => {
		press("body", 100); fire("mousemove", 125);
		expect(listening()).toBe(true);
		expect(marks()).toEqual([t(1.5), t(3.5)]);
		fire("mousemove", 150); fire("mouseup", 150);
		expect(marks()).toEqual([t(2), t(4)]);
		expect(listening()).toBe(false);
		press("body", 125); fire("mouseup", 125);
		expect(editor.playback.getCurrentTime()).toBe(t(2.5));
		expect(marks()).toEqual([t(2), t(4)]);
	});
});
