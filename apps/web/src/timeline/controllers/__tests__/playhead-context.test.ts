/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- DOM stand-ins, real core managers */
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
import type { PlayheadConfig } from "../playhead-controller";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let playhead: typeof import("../playhead-controller");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	playhead = await import("../playhead-controller");
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000, FPS = { numerator: 30, denominator: 1 };
const t = (seconds: number) => Math.round(seconds * S) as MediaTime;
const clip = (id: string) => ({
	id, name: id, type: "video", mediaId: "source", startTime: 0, duration: t(20), trimStart: 0, trimEnd: 0, sourceDuration: t(20), params: { opacity: 1 },
}) as unknown as TimelineElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = {
	editor: Editor;
	controller: InstanceType<typeof playhead.PlayheadController>;
	aId: string;
	bId: string;
	fire: (type: string, x: number) => void;
};

async function withScrub(run: (f: Fixture) => Promise<void>, source: "ruler" | "handle" = "handle") {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [clip("a")] } } as SceneTracks;
	b.tracks = { ...b.tracks, main: { ...b.tracks.main, elements: [clip("b")] } } as SceneTracks;
	const project = { metadata: { id: "playhead-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	await editor.scenes.switchToScene({ sceneId: b.id });
	editor.playback.seek({ time: t(6) });
	await editor.scenes.switchToScene({ sceneId: a.id });
	editor.playback.seek({ time: t(1) });
	editor.project.setTimelineViewState({ viewState: { zoomLevel: 1, scrollLeft: 0, playheadTime: t(1) } });
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const fakeWindow = {
		setTimeout, clearTimeout,
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set(); set.add(fn); listeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
	};
	const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const config = {
		context: {
			// Identical to the real hook binding. Both managers remain live across a timeline switch.
			getSnapshot: () => ({ projectId: editor.project.getActiveOrNull()?.metadata.id ?? null, sessionRevision: editor.project.getSessionRevision(), sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null }),
			subscribe: (fn: () => void) => { const p = editor.project.subscribe(fn), s = editor.scenes.subscribe(fn); return () => { p(); s(); }; },
		},
		zoomLevel: 1, duration: t(20),
		getCurrentTime: () => editor.playback.getCurrentTime(),
		getActiveProjectFps: () => FPS,
		isSnappingEnabled: () => false, isShiftHeld: () => false, getIsPlaying: () => editor.playback.getIsPlaying(),
		getRulerEl: () => ({ getBoundingClientRect: () => ({ left: 0 }) }) as HTMLDivElement,
		getRulerScrollEl: () => null, getTracksScrollEl: () => null, getPlayheadEl: () => null,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getSceneBookmarks: () => editor.scenes.getActiveScene().bookmarks,
		seek: (time: MediaTime) => editor.playback.seek({ time }),
		setScrubbing: (isScrubbing: boolean) => editor.playback.setScrubbing({ isScrubbing }),
		setTimelineViewState: (viewState: Parameters<Editor["project"]["setTimelineViewState"]>[0]["viewState"]) => editor.project.setTimelineViewState({ viewState }),
	} satisfies PlayheadConfig;
	const controller = new playhead.PlayheadController({ configRef: { current: config } });
	const fire = (type: string, x: number) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX: x, buttons: type === "mouseup" ? 0 : 1, button: 0, isTrusted: true }); };
	try {
		Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
		const press = { button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} } as never;
		if (source === "ruler") controller.onRulerMouseDown(press); else controller.onPlayheadMouseDown(press);
		fire("mousemove", 150);
		expect(editor.playback.getCurrentTime()).toBe(t(3));
		expect(editor.playback.getIsScrubbing()).toBe(true);
		expect(controller.isActive).toBe(true);
		await run({ editor, controller, aId: a.id, bId: b.id, fire });
	} finally {
		controller.destroy();
		editor.audio.dispose();
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
	}
}
for (const back of [false, true]) {
	test(`held scrub ends on A→B${back ? "→A" : ""}; late motion must not seek or save a view in another timeline`, async () => {
		await withScrub(async ({ editor, controller, aId, bId, fire }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const detached = !controller.isActive && !editor.playback.getIsScrubbing();
			expect(editor.playback.getCurrentTime()).toBe(t(6));
			if (back) await editor.scenes.switchToScene({ sceneId: aId });
			const expected = back ? t(3) : t(6);
			expect(editor.playback.getCurrentTime()).toBe(expected);
			const view = editor.project.getTimelineViewState();
			fire("mousemove", 350); fire("mouseup", 400);
			expect({ detached, time: editor.playback.getCurrentTime(), view: editor.project.getTimelineViewState(), active: controller.isActive, scrubbing: editor.playback.getIsScrubbing() }).toEqual({ detached: true, time: expected, view, active: false, scrubbing: false });
		}, back ? "ruler" : "handle");
	});
}
test("Esc after switch cannot seek the new timeline to the old press position", async () => {
	await withScrub(async ({ editor, controller, bId }) => {
		await editor.scenes.switchToScene({ sceneId: bId });
		const handled = cancelInteraction();
		expect({ handled, active: controller.isActive, scrubbing: editor.playback.getIsScrubbing(), time: editor.playback.getCurrentTime() }).toEqual({ handled: false, active: false, scrubbing: false, time: t(6) });
	});
});
test("same-project metadata update does not cancel an ordinary scrub; release saves final view", async () => {
	await withScrub(async ({ editor, controller, fire }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Rename" } } });
		expect(controller.isActive).toBe(true);
		fire("mousemove", 200);fire("mouseup", 250);
		expect(controller.isActive).toBe(false);
		expect(editor.playback.getIsScrubbing()).toBe(false);
		expect(editor.playback.getCurrentTime()).toBe(t(5));
		expect(editor.project.getTimelineViewState().playheadTime).toBe(t(5));
	});
});
test("project replacement matching scene IDs also cancels without overwriting the new view", async () => {
	await withScrub(async ({ editor, controller, fire }) => {
		const project = editor.project.getActive()!;
		const view = { zoomLevel: 3, scrollLeft: 81, playheadTime: t(9) };
		editor.project.setActiveProject({ project: { ...project, timelineViewState: view, metadata: { ...project.metadata, id: "other-project" } } });
		const detached = !controller.isActive && !editor.playback.getIsScrubbing();
		editor.playback.seek({ time: t(9) }); fire("mousemove", 350); fire("mouseup", 400);
		expect({ detached, time: editor.playback.getCurrentTime(), view: editor.project.getTimelineViewState() }).toEqual({ detached: true, time: t(9), view });
	});
});
