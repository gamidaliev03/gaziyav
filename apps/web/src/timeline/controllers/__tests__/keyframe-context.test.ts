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
type Fixture = { editor: Editor; controller: InstanceType<typeof drag.KeyframeDragController>; aId: string; bId: string; aTracks: SceneTracks; bTracks: SceneTracks; fire: (type: string, x: number) => void; };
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

async function withDrag(run: (f: Fixture) => Promise<void>, { sameIds = true }: { sameIds?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	const element = clip("picture");
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [element] } } as SceneTracks;
	b.tracks = sameIds ? structuredClone(a.tracks) : { ...b.tracks, main: { ...b.tracks.main, elements: [clip("other")] } } as SceneTracks;
	const project = { metadata: { id: "keyframe-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	const refs: SelectedKeyframeRef[] = ["key-1", "key-2"].map(keyframeId => ({ trackId: a.tracks.main.id, elementId: element.id, propertyPath: "opacity", keyframeId }));
	const doc = eventHub(), win = Object.assign(eventHub(), { setTimeout, clearTimeout });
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
		controller.onKeyframeMouseDown({ event: { button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} } as never, keyframes: refs });
		fire("mousemove", 130);
		expect(controller.keyframeDragState.isDragging).toBe(true);
		expect(controller.keyframeDragState.deltaTicks).toBe(.6 * S);
		expect(times(editor.scenes.getActiveScene().tracks)).toEqual([S, 2 * S]);
		expect(editor.command.depth()).toBe(0);
		await run({ editor, controller, aId: a.id, bId: b.id, aTracks: a.tracks, bTracks: b.tracks, fire });
	} finally {
		controller.destroy();
		editor.audio.dispose();
		if (oldDocument) Object.defineProperty(globals, "document", oldDocument); else delete globals.document;
		if (oldWindow) Object.defineProperty(globals, "window", oldWindow); else delete globals.window;
	}
}

for (const back of [false, true]) {
	test(`held two-key group is cancelled A→B${back ? "→A" : ""}; legacy matching ids cannot retime other timeline or add Undo`, async () => {
		await withDrag(async ({ editor, controller, aId, bId, aTracks, bTracks, fire }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const ended = !controller.isActive, ghostGone = !controller.keyframeDragState.isDragging;
			if (back) await editor.scenes.switchToScene({ sceneId: aId });
			fire("mousemove", 150);fire("mouseup", 160);
			expect({
				ended, ghostGone, depth: editor.command.depth(),
				a: editor.scenes.getScenes().find(s => s.id === aId)?.tracks,
				b: editor.scenes.getScenes().find(s => s.id === bId)?.tracks,
			}).toEqual({ ended: true, ghostGone: true, depth: 0, a: aTracks, b: bTracks });
		});
	});
}
test("ordinary distinct-ID scene switch also cancels immediately before React unmount", async () => {
	await withDrag(async ({ editor, controller, bId, aTracks, bTracks, fire, aId }) => {
		await editor.scenes.switchToScene({ sceneId: bId });
		const ended = !controller.isActive;
		fire("mouseup", 160);
		expect({ ended, depth: editor.command.depth(), a: editor.scenes.getScenes().find(s => s.id === aId)?.tracks, b: editor.scenes.getActiveScene().tracks }).toEqual({ ended: true, depth: 0, a: aTracks, b: bTracks });
	}, { sameIds: false });
});
test("same-project metadata update leaves two-key drag active, exact release commits once, Undo restores", async () => {
	await withDrag(async ({ editor, controller, bId, aTracks, bTracks, fire }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Rename" } } });
		expect(controller.isActive).toBe(true);
		fire("mouseup", 160);
		expect(times(editor.scenes.getActiveScene().tracks)).toEqual([2.2 * S, 3.2 * S]);
		expect(editor.command.depth()).toBe(1);
		expect(editor.scenes.getScenes().find(s => s.id === bId)?.tracks).toEqual(bTracks);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
	});
});

test("project change with matching scene and key IDs cancels old gesture, even without a new scene render", async () => {
	await withDrag(async ({ editor, controller, aTracks, fire }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "different-project" } } });
		const ended = !controller.isActive;
		fire("mouseup", 160);
		expect({ ended, depth: editor.command.depth(), tracks: editor.scenes.getActiveScene().tracks }).toEqual({ ended: true, depth: 0, tracks: aTracks });
	});
});
