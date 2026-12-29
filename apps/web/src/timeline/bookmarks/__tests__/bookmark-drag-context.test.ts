/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- actual React hook closure and core managers, small DOM event stand-ins */
import { beforeAll, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { TimelineElement, SceneTracks } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let drag: typeof import("../hooks/use-bookmark-drag");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	drag = await import("../hooks/use-bookmark-drag");
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000, FPS = { numerator: 30, denominator: 1 };
const t = (seconds: number) => Math.round(seconds * S) as MediaTime;
const clip = (id: string) => ({
	id, name: id, type: "video", mediaId: "source", startTime: 0, duration: t(6), trimStart: 0, trimEnd: 0, sourceDuration: t(6), params: {},
}) as unknown as TimelineElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = {
	editor: Editor;
	aId: string;
	bId: string;
	fire: (type: string, x: number, button?: number, buttons?: number) => void;
	listeners: Map<string, Set<(event: unknown) => void>>;
	marks: () => unknown;
	snapChanges: (unknown | null)[];
};
const initial = [{ name: "A", bookmarks: [{ time: t(1), note: "A chapter" }] }, { name: "B", bookmarks: [{ time: t(1), note: "B note" }] }];

async function withDrag(run: (f: Fixture) => Promise<void>, { pending = false, snap = false }: { pending?: boolean; snap?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [clip("a")] } } as SceneTracks;
	b.tracks = { ...b.tracks, main: { ...b.tracks.main, elements: [clip("b")] } } as SceneTracks;
	a.bookmarks = [{ time: t(1), note: "A chapter" }];
	b.bookmarks = [{ time: t(1), note: "B note" }];
	const project = { metadata: { id: "bookmark-drag-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	editor.playback.seek({ time: t(1.5) });
	const snapChanges: (unknown | null)[] = [];
	let hook: ReturnType<typeof drag.useBookmarkDrag> | undefined;
	function Harness() {
		hook = drag.useBookmarkDrag({
			zoomLevel: 1, snappingEnabled: snap,
			scrollRef: { current: { getBoundingClientRect: () => ({ left: 0 }), scrollLeft: 0 } as HTMLElement },
			onSnapPointChange: (point) => snapChanges.push(point),
		});
		return createElement("div");
	}
	// Use React itself to instantiate the real hook; no mocked hook implementation or editor command.
	// SSR has no effects/re-render; the test exercises listeners and manager mutation, not DOM painting.
	renderToString(createElement(Harness));
	if (!hook) throw new Error("Hook was not mounted");
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const eventHub = {
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set(); set.add(fn); listeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
	};
	const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window"), oldDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fire = (type: string, x: number, button = 0, buttons = type === "mouseup" ? 0 : 1) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX: x, clientY: 0, button, buttons, isTrusted: true }); };
	const marks = () => editor.scenes.getScenes().map(({ name, bookmarks }) => ({ name, bookmarks }));
	try {
		Object.defineProperty(globalThis, "window", { configurable: true, value: { ...eventHub, setTimeout, clearTimeout } });
		Object.defineProperty(globalThis, "document", { configurable: true, value: eventHub });
		hook.handleBookmarkMouseDown({ event: { button: 0, clientX: 50, clientY: 0, preventDefault() {}, stopPropagation() {} } as never, bookmark: a.bookmarks[0] });
		if (!pending) fire("mousemove", 75);
		expect(listeners.get("mousemove")?.size).toBe(1);
		expect(marks()).toEqual(initial);
		expect(editor.command.depth()).toBe(0);
		if (snap && !pending) expect(snapChanges.at(-1)).toMatchObject({ type: "playhead", time: t(1.5) });
		await run({ editor, aId: a.id, bId: b.id, fire, listeners, marks, snapChanges });
	} finally {
		// End any leftover press on failure without affecting another test/project.
		cancelInteraction();
		fire("mouseup", 50);
		editor.audio.dispose();
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
		if (oldDoc) Object.defineProperty(globalThis, "document", oldDoc); else Reflect.deleteProperty(globalThis, "document");
	}
}
for (const back of [false, true]) {
	test(`held marker cancels when switching A→B${back ? "→A" : ""}; identical frame in another timeline is not the same bookmark`, async () => {
		await withDrag(async ({ editor, aId, bId, fire, listeners, marks, snapChanges }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const detached = (listeners.get("mousemove")?.size ?? 0) === 0;
			const guideCleared = snapChanges.at(-1) === null;
			if (back) await editor.scenes.switchToScene({ sceneId: aId });
			fire("mousemove", 100); fire("mouseup", 125);
			expect({ detached, guideCleared, marks: marks(), depth: editor.command.depth() }).toEqual({ detached: true, guideCleared: true, marks: initial, depth: 0 });
		}, { snap: true });
	});
}
test("project replacement with matching scene IDs ends held marker without modifying new project", async () => {
	await withDrag(async ({ editor, fire, listeners, marks }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "different-project" } } });
		const detached = (listeners.get("mousemove")?.size ?? 0) === 0;
		fire("mouseup", 100);
		expect({ detached, marks: marks(), depth: editor.command.depth() }).toEqual({ detached: true, marks: initial, depth: 0 });
	});
});
test("pending marker click is cancelled on timeline change; no old listeners survive", async () => {
	await withDrag(async ({ editor, bId, fire, listeners, marks }) => {
		await editor.scenes.switchToScene({ sceneId: bId });
		const detached = (listeners.get("mouseup")?.size ?? 0) === 0;
		fire("mousemove", 100); fire("mouseup", 125);
		expect({ detached, marks: marks(), depth: editor.command.depth() }).toEqual({ detached: true, marks: initial, depth: 0 });
	}, { pending: true });
});
test("secondary release cannot commit a still-held primary marker drag; final primary release and Undo work", async () => {
	await withDrag(async ({ editor, fire, listeners, marks }) => {
		fire("mouseup", 80, 1, 1); // release middle while primary is still held
		const held = { depth: editor.command.depth(), marks: marks(), listening: listeners.get("mousemove")?.size };
		fire("mousemove", 100); fire("mouseup", 125, 0, 0);
		const landed = structuredClone(marks());
		expect({ held, landed, depth: editor.command.depth() }).toEqual({
			held: { depth: 0, marks: initial, listening: 1 },
			landed: [{ name: "A", bookmarks: [{ time: t(2.5), note: "A chapter" }] }, initial[1]], depth: 1,
		});
		editor.command.undo();
		expect(marks()).toEqual(initial);
	});
});
test("same-project metadata update does not cancel ordinary marker movement, one Undo returns", async () => {
	await withDrag(async ({ editor, fire, listeners, marks }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Rename" } } });
		expect(listeners.get("mousemove")?.size).toBe(1);
		fire("mouseup", 100);
		expect(marks()).toEqual([{ name: "A", bookmarks: [{ time: t(2), note: "A chapter" }] }, initial[1]]);
		expect(editor.command.depth()).toBe(1);
		editor.command.undo(); expect(marks()).toEqual(initial);
	});
});
test("release back on the bookmark's own frame still does not add Undo", async () => {
	await withDrag(async ({ editor, fire, marks }) => {
		fire("mouseup", 50);
		expect(marks()).toEqual(initial); expect(editor.command.depth()).toBe(0);
	});
});

test("Escape immediately abandons the held marker and its snap guide; stale move/release changes no history", async () => {
	await withDrag(async ({ editor, fire, listeners, marks, snapChanges }) => {
		const cancelled = cancelInteraction();
		const detached = (listeners.get("mousemove")?.size ?? 0) === 0;
		const guideCleared = snapChanges.at(-1) === null;
		fire("mousemove", 100); fire("mouseup", 125);
		expect({ cancelled, detached, guideCleared, marks: marks(), depth: editor.command.depth() }).toEqual({ cancelled: true, detached: true, guideCleared: true, marks: initial, depth: 0 });
	}, { snap: true });
});
for (const event of ["blur", "pointercancel"] as const) {
	test(`interrupted marker drag (${event}) clears ownership before any late pointer event`, async () => {
		await withDrag(async ({ editor, fire, listeners, marks, snapChanges }) => {
			fire(event, 75);
			const detached = (listeners.get("mousemove")?.size ?? 0) === 0;
			const guideCleared = snapChanges.at(-1) === null;
			fire("mousemove", 100); fire("mouseup", 125);
			expect({ detached, guideCleared, marks: marks(), depth: editor.command.depth() }).toEqual({ detached: true, guideCleared: true, marks: initial, depth: 0 });
		}, { snap: true });
	});
}
test("returning to the window without a held primary button is not a drop target; marker stays at original frame", async () => {
	await withDrag(async ({ editor, fire, listeners, marks, snapChanges }) => {
		fire("mousemove", 250, 0, 0);
		const detached = (listeners.get("mousemove")?.size ?? 0) === 0;
		const guideCleared = snapChanges.at(-1) === null;
		fire("mouseup", 275);
		expect({ detached, guideCleared, marks: marks(), depth: editor.command.depth() }).toEqual({ detached: true, guideCleared: true, marks: initial, depth: 0 });
	}, { snap: true });
});
test("Escape during pending marker press cancels the gesture before any preview can begin", async () => {
	await withDrag(async ({ editor, fire, listeners, marks }) => {
		const cancelled = cancelInteraction();
		const detached = (listeners.get("mousemove")?.size ?? 0) === 0;
		fire("mousemove", 125); fire("mouseup", 125);
		expect({ cancelled, detached, marks: marks(), depth: editor.command.depth() }).toEqual({ cancelled: true, detached: true, marks: initial, depth: 0 });
	}, { pending: true });
});
