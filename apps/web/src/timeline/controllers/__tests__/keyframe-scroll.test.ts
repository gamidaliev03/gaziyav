import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { Command } from "@/commands/base-command";
import type { SelectedKeyframeRef } from "@/animation/types";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let drag: typeof import("../keyframe-drag-controller");
let animation: typeof import("@/animation");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	drag = await import("../keyframe-drag-controller");
	animation = await import("@/animation");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000, FPS = { numerator: 25, denominator: 1 };
const clip = (id: string) => ({
	id, name: id, type: "video", mediaId: "source", startTime: 0, duration: 5 * S, trimStart: 0, trimEnd: 0, sourceDuration: 5 * S, params: { opacity: 1 },
	animations: { opacity: { keys: [{ id: "key-1", time: S, value: .25, segmentToNext: "linear", tangentMode: "auto" }, { id: "key-2", time: 2 * S, value: .75, segmentToNext: "linear", tangentMode: "auto" }] } },
}) as unknown as TimelineElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = { scroll: (left: number) => void; editor: Editor; controller: InstanceType<typeof drag.KeyframeDragController>; aId: string; bId: string; aTracks: SceneTracks; bTracks: SceneTracks; fire: (type: string, x: number) => void; };
const times = (tracks: SceneTracks) => ["key-1", "key-2"].map(keyframeId => Number(animation.getKeyframeById({ animations: tracks.main.elements[0].animations, propertyPath: "opacity", keyframeId })?.time));

function eventHub() {
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	return {
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set();
			set.add(fn); listeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
		fire(type: string, fields: object) { for (const fn of [...(listeners.get(type) ?? [])]) fn(fields); },
	};
}

async function withDrag(run: (f: Fixture) => Promise<void>, { moved = true }: { moved?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	const element = clip("picture");
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [element] } } as SceneTracks;
	b.tracks = structuredClone(a.tracks);
	const project = { metadata: { id: "keyframe-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	const refs: SelectedKeyframeRef[] = ["key-1", "key-2"].map(keyframeId => ({ trackId: a.tracks.main.id, elementId: element.id, propertyPath: "opacity", keyframeId }));
	const doc = eventHub(), win = Object.assign(eventHub(), { setTimeout, clearTimeout });
	const scroller = Object.assign(eventHub(), { scrollLeft: 100 });
	const scroll = (left: number) => { scroller.scrollLeft = left; scroller.fire("scroll", {}); };
	const globals = globalThis as unknown as Record<string, unknown>;
	const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document"), oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	// Context adapter is identical to the production hook; real command execution targets the actual active scene.
	const config = {
		context: {
			getSnapshot: () => ({ projectId: editor.project.getActiveOrNull()?.metadata.id ?? null, sessionRevision: editor.project.getSessionRevision(), sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null }),
			subscribe: (fn: () => void) => { const p = editor.project.subscribe(fn), s = editor.scenes.subscribe(fn); return () => { p(); s(); }; },
		},
		element, zoomLevel: 1, getFps: () => FPS, displayedStartTime: 0, selectedKeyframes: refs,
		isKeyframeSelected: () => true, executeCommand: (command: Command) => editor.command.execute({ command }),
		setKeyframeSelection() {}, toggleKeyframeSelection() {}, selectKeyframeRange() {}, seek() {}, getTotalDuration: () => 5 * S,
	};
	const controller = new drag.KeyframeDragController({ configRef: { current: config as never } });
	const fire = (type: string, x: number) => doc.fire(type, { clientX: x, buttons: type === "mouseup" ? 0 : 1, button: 0, isTrusted: true });
	try {
		Object.defineProperty(globals, "document", { configurable: true, value: doc });
		Object.defineProperty(globals, "window", { configurable: true, value: win });
		controller.onKeyframeMouseDown({ event: { button: 0, clientX: 100, currentTarget: { closest: (selector: string) => selector === "[data-timeline-tracks-scroll]" ? scroller : null }, preventDefault() {}, stopPropagation() {} } as never, keyframes: refs });
		if (moved) {
			fire("mousemove", 130);
			expect(controller.keyframeDragState.isDragging).toBe(true);
			expect(controller.keyframeDragState.deltaTicks).toBe(.6 * S);
		}
		expect(times(editor.scenes.getActiveScene().tracks)).toEqual([S, 2 * S]);
		expect(editor.command.depth()).toBe(0);
		await run({ scroll, editor, controller, aId: a.id, bId: b.id, aTracks: a.tracks, bTracks: b.tracks, fire });
	} finally {
		controller.destroy();
		editor.audio.dispose();
		if (oldDocument) Object.defineProperty(globals, "document", oldDocument); else delete globals.document;
		if (oldWindow) Object.defineProperty(globals, "window", oldWindow); else delete globals.window;
	}
}


const ghost = (controller: InstanceType<typeof drag.KeyframeDragController>) => controller.getVisualOffsetPx({
	indicatorTime: S as never, indicatorOffsetPx: 50, isBeingDragged: true, displayedStartTime: 0 as never, elementLeft: 0,
});
test("horizontal scroll while holding two compact diamonds keeps the ghost under the same pointer and commits exact content time", async () => {
	await withDrag(async ({ editor, controller, scroll, fire, aTracks }) => {
		const before = ghost(controller);
		scroll(150); // view translated 50px with no new mousemove
		const preview = { delta: controller.keyframeDragState.deltaTicks, shift: ghost(controller) - before, depth: editor.command.depth() };
		fire("mouseup", 130);
		expect({ preview, times: times(editor.scenes.getActiveScene().tracks), depth: editor.command.depth() }).toEqual({
			preview: { delta: 1.6 * S, shift: 50, depth: 0 }, times: [2.6 * S, 3.6 * S], depth: 1,
		});
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});
test("scroll-only press moves the two diamonds in content coordinates rather than registering a click", async () => {
	await withDrag(async ({ editor, controller, scroll, fire, aTracks }) => {
		scroll(120);
		const held = { active: controller.keyframeDragState.isDragging, delta: controller.keyframeDragState.deltaTicks };
		fire("mouseup", 100);
		expect({ held, times: times(editor.scenes.getActiveScene().tracks), depth: editor.command.depth() }).toEqual({ held: { active: true, delta: .4 * S }, times: [1.4 * S, 2.4 * S], depth: 1 });
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	}, { moved: false });
});
test("leftward scroll changes the held group delta; final actual release coordinate still wins", async () => {
	await withDrag(async ({ editor, controller, scroll, fire, aTracks }) => {
		scroll(90);
		const held = controller.keyframeDragState.deltaTicks;
		fire("mouseup", 140);
		expect({ held, times: times(editor.scenes.getActiveScene().tracks), depth: editor.command.depth() }).toEqual({ held: .4 * S, times: [1.6 * S, 2.6 * S], depth: 1 });
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});
test("scene change removes the old scroll listener; late scroll and pointer release cannot commit", async () => {
	await withDrag(async ({ editor, controller, scroll, fire, aTracks, bTracks, aId, bId }) => {
		await editor.scenes.switchToScene({ sceneId: bId });
		scroll(160); fire("mouseup", 130);
		expect(controller.isActive).toBe(false); expect(editor.command.depth()).toBe(0);
		expect(editor.scenes.getActiveScene().tracks).toEqual(bTracks); expect(editor.scenes.getScenes().find(s=>s.id===aId)?.tracks).toEqual(aTracks);
	});
});
test("same-scroll ordinary group movement keeps previous behavior and exact one Undo", async () => {
	await withDrag(async ({ editor, controller, scroll, fire, aTracks }) => {
		scroll(100); expect(controller.keyframeDragState.deltaTicks).toBe(.6 * S);
		fire("mouseup", 160); expect(times(editor.scenes.getActiveScene().tracks)).toEqual([2.2 * S, 3.2 * S]); expect(editor.command.depth()).toBe(1);
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});
