/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- DOM stand-ins; real editor managers */
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
import type { MouseEvent as ReactMouseEvent } from "react";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let seek: typeof import("../seek-controller");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	seek = await import("../seek-controller");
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
	aId: string;
	bId: string;
	press: (button?: number) => void;
	release: (button?: number, x?: number, elapsed?: number) => void;
	selectHere: () => void;
	isSelecting: (active: boolean) => void;
	state: () => { time: MediaTime; view: ReturnType<Editor["project"]["getTimelineViewState"]>; selected: ReturnType<Editor["selection"]["getSelectedElements"]>; depth: number };
};
async function withPending(run: (f: Fixture) => Promise<void>, source: "tracks" | "ruler" = "tracks") {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [clip("a")] } } as SceneTracks;
	b.tracks = { ...b.tracks, main: { ...b.tracks.main, elements: [clip("b")] } } as SceneTracks;
	const project = { metadata: { id: "seek-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({project});
	editor.scenes.setScenes({scenes:[a,b],activeSceneId:a.id});
	await editor.scenes.switchToScene({sceneId:b.id});
	editor.playback.seek({time:t(6)});
	await editor.scenes.switchToScene({sceneId:a.id});
	editor.playback.seek({time:t(1)});
	editor.project.setTimelineViewState({viewState:{zoomLevel:1,scrollLeft:0,playheadTime:t(1)}});
	const selectHere=()=>{const main=editor.scenes.getActiveScene().tracks.main;editor.selection.setSelectedElements({elements:[{trackId:main.id,elementId:main.elements[0]!.id}]});};
	selectHere();
	const viewport={scrollLeft:0,getBoundingClientRect:()=>({left:0})} as HTMLDivElement;
	const config={
		// Same project/session/scene ownership as the other timeline controllers.
		context: {
			getSnapshot:()=>({projectId:editor.project.getActiveOrNull()?.metadata.id??null,sessionRevision:editor.project.getSessionRevision(),sceneId:editor.scenes.getActiveSceneOrNull()?.id??null}),
			subscribe:(listener:()=>void)=>{const p=editor.project.subscribe(listener),s=editor.scenes.subscribe(listener);return ()=>{p();s();};},
		},
		zoomLevel:1,duration:t(20),isSelecting:false,
		getPlayheadEl:()=>null,getTrackLabelsEl:()=>null,getRulerScrollEl:()=>viewport,getTracksScrollEl:()=>viewport,
		getActiveProjectFps:()=>FPS,
		clearSelectedElements:()=>editor.selection.clearSelection(),
		seek:(time:MediaTime)=>editor.playback.seek({time}),
		setTimelineViewState:(viewState:ReturnType<Editor["project"]["getTimelineViewState"]>)=>editor.project.setTimelineViewState({viewState}),
	};
	const controller=new seek.SeekController({configRef:{current:config}});
	const event=(button:number,x:number,timeStamp:number)=>({button,buttons:button===0?0:1,clientX:x,clientY:80,timeStamp,target:{}} as ReactMouseEvent);
	const press=(button=0)=>source==="tracks"?controller.onTracksMouseDown(event(button,100,100)):controller.onRulerMouseDown(event(button,100,100));
	// TimelineTrack directly forwards mouseup, not click, to onTracksClick.
	const release=(button=0,x=100,elapsed=120)=>source==="tracks"?controller.onTracksClick(event(button,x,100+elapsed)):controller.onRulerClick(event(button,x,100+elapsed));
	const state=()=>({time:editor.playback.getCurrentTime(),view:editor.project.getTimelineViewState(),selected:editor.selection.getSelectedElements(),depth:editor.command.depth()});
	try{await run({editor,aId:a.id,bId:b.id,press,release,selectHere,isSelecting:(active)=>{config.isSelecting=active;},state});}
	finally{controller.destroy();editor.audio.dispose();}
}

test("actual empty-track middle mouseup cannot consume a pending primary seek/deselect; primary release still can",async()=>{
	await withPending(async({press,release,state})=>{
		const before=state();press();release(1);const secondary=state();release();const primary=state();
		expect({secondary,primary}).toEqual({secondary:before,primary:{time:t(2),view:{zoomLevel:1,scrollLeft:0,playheadTime:t(2)},selected:[],depth:before.depth}});
	});
});
for(const back of [false,true]){
	test(`pending empty track click cannot seek or deselect after A→B${back?"→A":""}`,async()=>{
		await withPending(async({editor,aId,bId,press,release,selectHere,state})=>{
			press();await editor.scenes.switchToScene({sceneId:bId});if(back)await editor.scenes.switchToScene({sceneId:aId});selectHere();const now=state();release();expect(state()).toEqual(now);
			// A fresh primary click in the current scene still works.
			press();release();expect(state()).toEqual({time:t(2),view:{zoomLevel:1,scrollLeft:0,playheadTime:t(2)},selected:[],depth:now.depth});
		});
	});
}
test("old press cannot seek or clear selection when project session changes but scene IDs match",async()=>{
	await withPending(async({editor,press,release,selectHere,state})=>{
		press();const active=editor.project.getActive()!;
		editor.project.setActiveProject({project:{...active,metadata:{...active.metadata,id:"other"},timelineViewState:{zoomLevel:3,scrollLeft:81,playheadTime:t(9)}}});
		editor.playback.seek({time:t(9)});selectHere();const now=state();release();expect(state()).toEqual(now);
	});
});
test("same-project metadata update keeps valid primary background seek",async()=>{
	await withPending(async({editor,press,release,state})=>{
		const before=state();press();const active=editor.project.getActive()!;editor.project.setActiveProject({project:{...active,metadata:{...active.metadata,name:"Renamed"}}});release();expect(state()).toEqual({time:t(2),view:{zoomLevel:1,scrollLeft:0,playheadTime:t(2)},selected:[],depth:before.depth});
	});
});
test("marquee selection, long press, moved release and nonprimary-only clicks never seek",async()=>{
	await withPending(async({press,release,isSelecting,state})=>{
		const before=state();press();isSelecting(true);release();isSelecting(false);expect(state()).toEqual(before);
		press();release(0,106);expect(state()).toEqual(before);
		press();release(0,100,501);expect(state()).toEqual(before);
		press(2);release(2);expect(state()).toEqual(before);
	});
});
test("ordinary ruler pending press and primary click use the same valid route",async()=>{
	await withPending(async({press,release,state})=>{
		const before=state();press();release();expect(state()).toEqual({time:t(2),view:{zoomLevel:1,scrollLeft:0,playheadTime:t(2)},selected:[],depth:before.depth});
	},"ruler");
});
