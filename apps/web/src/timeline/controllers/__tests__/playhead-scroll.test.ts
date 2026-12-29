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
let zoom: typeof import("../zoom-controller");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	playhead = await import("../playhead-controller");
	zoom = await import("../zoom-controller");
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
	scroll: (left:number, notify?:boolean) => void;
	scrollListeners: Map<string, Set<(event: unknown)=>void>>;
	seeks: MediaTime[];
	viewport: HTMLDivElement;
};

async function withScrub(run: (f: Fixture) => Promise<void>, {source = "handle", pending = false, snap = false}: {source?:"ruler"|"handle";pending?:boolean;snap?:boolean} = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [clip("a")] } } as SceneTracks;
	if (snap) a.bookmarks = [{time: t(2.1),note:"Nearby bookmark"}];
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
	const scrollListeners = new Map<string, Set<(event: unknown)=>void>>();
	const scroller = {
		scrollLeft:0,
		addEventListener(type:string, fn:(event:unknown)=>void) { const set=scrollListeners.get(type)??new Set();set.add(fn);scrollListeners.set(type,set); },
		removeEventListener(type:string, fn:(event:unknown)=>void) {scrollListeners.get(type)?.delete(fn);},
	};
	const scroll = (left:number,notify=true) => {scroller.scrollLeft=left;if(notify) for(const fn of [...(scrollListeners.get("scroll")??[])]) fn({});};
	const seeks: MediaTime[] = [];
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
		isSnappingEnabled: () => snap, isShiftHeld: () => false, getIsPlaying: () => editor.playback.getIsPlaying(),
		getRulerEl: () => ({ getBoundingClientRect: () => ({ left: -scroller.scrollLeft }) }) as HTMLDivElement,
		getRulerScrollEl: () => scroller as unknown as HTMLDivElement, getTracksScrollEl: () => scroller as unknown as HTMLDivElement, getPlayheadEl: () => null,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getSceneBookmarks: () => editor.scenes.getActiveScene().bookmarks,
		seek: (time: MediaTime) => {seeks.push(time);editor.playback.seek({ time });},
		setScrubbing: (isScrubbing: boolean) => editor.playback.setScrubbing({ isScrubbing }),
		setTimelineViewState: (viewState: Parameters<Editor["project"]["setTimelineViewState"]>[0]["viewState"]) => editor.project.setTimelineViewState({ viewState }),
	} satisfies PlayheadConfig;
	const controller = new playhead.PlayheadController({ configRef: { current: config } });
	const fire = (type: string, x: number) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX: x, buttons: type === "mouseup" ? 0 : 1, button: 0, isTrusted: true }); };
	try {
		Object.defineProperty(globalThis, "window", { configurable: true, value: fakeWindow });
		const press = { button: 0, clientX: 100, preventDefault() {}, stopPropagation() {} } as never;
		if (source === "ruler") controller.onRulerMouseDown(press); else controller.onPlayheadMouseDown(press);
		if(!pending){ fire("mousemove", 150); expect(editor.playback.getCurrentTime()).toBe(t(3)); }
		expect(editor.playback.getIsScrubbing()).toBe(true);
		expect(controller.isActive).toBe(true);
		await run({ editor, controller, aId: a.id, bId: b.id, fire, scroll, scrollListeners, seeks, viewport: scroller as unknown as HTMLDivElement });
	} finally {
		controller.destroy();
		editor.audio.dispose();
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
	}
}

test("stationary held playhead follows horizontally scrolled ruler and release saves exact new time/view", async () => {
	await withScrub(async ({editor,controller,scroll,fire,scrollListeners}) => {
		scroll(50); const held=editor.playback.getCurrentTime();
		fire("mouseup",150);
		expect({held,time:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState(),active:controller.isActive,scrubbing:editor.playback.getIsScrubbing(),listeners:scrollListeners.get("scroll")?.size??0}).toEqual({held:t(4),time:t(4),view:{zoomLevel:1,scrollLeft:50,playheadTime:t(4)},active:false,scrubbing:false,listeners:0});
	});
});
test("same-coordinate release samples changed ruler geometry even before its async scroll event", async () => {
	await withScrub(async ({editor,scroll,fire}) => {
		scroll(50,false);expect(editor.playback.getCurrentTime()).toBe(t(3));
		fire("mouseup",150);
		expect({time:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState()}).toEqual({time:t(4),view:{zoomLevel:1,scrollLeft:50,playheadTime:t(4)}});
	});
});
test("ruler press with no move becomes a scrub on horizontal wheel, uses normal snapping, saves same time", async () => {
	await withScrub(async ({editor,scroll,fire}) => {
		expect(editor.playback.getCurrentTime()).toBe(t(2));
		scroll(4);const held=editor.playback.getCurrentTime();fire("mouseup",100);
		expect({held,at:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState()}).toEqual({held:t(2.1),at:t(2.1),view:{zoomLevel:1,scrollLeft:4,playheadTime:t(2.1)}});
	},{source:"ruler",pending:true,snap:true});
});
test("ordinary ruler click still ignores nearby element/marker snap, no horizontal movement", async () => {
	await withScrub(async ({editor,scroll,fire}) => {
		scroll(0);fire("mouseup",100);
		expect(editor.playback.getCurrentTime()).toBe(t(2));expect(editor.project.getTimelineViewState().playheadTime).toBe(t(2));
	},{source:"ruler",pending:true,snap:true});
});
test("existing auto-scroll synthetic move already samples geometry; following scroll event must not seek twice", async () => {
	await withScrub(async ({editor,scroll,fire,seeks}) => {
		scroll(50,false);fire("mousemove",150);
		const last=seeks.length;expect(editor.playback.getCurrentTime()).toBe(t(4));
		scroll(50);expect(seeks.length).toBe(last);
		fire("mouseup",150);expect(editor.playback.getCurrentTime()).toBe(t(4));
	});
});
test("Escape after scroll restores original playhead; late scroll and release cannot alter it", async () => {
	await withScrub(async ({editor,controller,scroll,fire,scrollListeners}) => {
		scroll(50);const held=editor.playback.getCurrentTime();const handled=cancelInteraction();
		scroll(80);fire("mouseup",150);
		expect({held,handled,at:editor.playback.getCurrentTime(),active:controller.isActive,scrubbing:editor.playback.getIsScrubbing(),listeners:scrollListeners.get("scroll")?.size??0}).toEqual({held:t(4),handled:true,at:t(1),active:false,scrubbing:false,listeners:0});
	});
});
test("context change removes owning scroll listener: old viewport events cannot seek the new timeline", async () => {
	await withScrub(async ({editor,controller,scroll,fire,scrollListeners,bId}) => {
		await editor.scenes.switchToScene({sceneId:bId});const view=editor.project.getTimelineViewState();
		scroll(80);fire("mouseup",150);
		expect({at:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState(),active:controller.isActive,listeners:scrollListeners.get("scroll")?.size??0}).toEqual({at:t(6),view,active:false,listeners:0});
	});
});

// Actual wheel save callback runs 300ms after a held scrub, just as in the native timeline.
test("Escape after the held scroll debounce persists the restored time with the current viewport", async () => {
	await withScrub(async ({editor,controller,scroll,fire,viewport}) => {
		const zoomCtrl = new zoom.ZoomController({initialZoom:1,configRef:{current:{
			minZoom:1,getContainerEl:()=>null,getTracksScrollEl:()=>viewport,getRulerScrollEl:()=>viewport,
			getCurrentPlayheadTime:()=>editor.playback.getCurrentTime(),seek:(time)=>editor.playback.seek({time}),
			setTimelineViewState:(viewState)=>editor.project.setTimelineViewState({viewState}),
		}}});
		try {
			scroll(50); zoomCtrl.saveScrollPosition();
			await new Promise(resolve=>setTimeout(resolve,350));
			expect(editor.project.getTimelineViewState()).toEqual({zoomLevel:1,scrollLeft:50,playheadTime:t(4)});
			const cancelled=cancelInteraction(); fire("mousemove",250); fire("mouseup",250);
			expect({cancelled,time:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState(),active:controller.isActive,scrubbing:editor.playback.getIsScrubbing()}).toEqual({
				cancelled:true,time:t(1),view:{zoomLevel:1,scrollLeft:50,playheadTime:t(1)},active:false,scrubbing:false,
			});
		} finally {zoomCtrl.destroy();}
	});
});
test("a same-context blur cancellation also restores the remembered playhead, while keeping the wheel position", async () => {
	await withScrub(async ({editor,controller,scroll,fire})=>{
		scroll(50);
		editor.project.setTimelineViewState({viewState:{zoomLevel:1,scrollLeft:50,playheadTime:editor.playback.getCurrentTime()}});
		fire("blur",150); fire("mouseup",150);
		expect({time:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState(),active:controller.isActive}).toEqual({time:t(1),view:{zoomLevel:1,scrollLeft:50,playheadTime:t(1)},active:false});
	});
});
