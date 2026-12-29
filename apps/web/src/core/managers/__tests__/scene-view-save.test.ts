/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- real core/serializer; fake final storage sink */
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject, TTimelineViewState } from "@/project/types";
import type { SerializedProject } from "@/services/storage/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let zoom: typeof import("@/timeline/controllers/zoom-controller");
let storage: typeof import("@/services/storage/service");
let writes: SerializedProject[] = [];
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	zoom = await import("@/timeline/controllers/zoom-controller");
	storage = await import("@/services/storage/service");
	const service = storage.storageService as unknown as Record<string, unknown>;
	service.saveProject = async () => {};
	service.saveSerializedProject = async ({serialized}:{serialized:SerializedProject}) => {writes.push(structuredClone(serialized));};
	const recovery = await import("@/services/storage/recovery");
	(recovery.projectBackups as unknown as Record<string,unknown>).add = async()=>{};
});
const S=120000, FPS={numerator:30,denominator:1};
const t=(seconds:number)=>Math.round(seconds*S) as MediaTime;
const clip=(id:string,duration:number)=>({id,type:"text",name:id,startTime:0,duration:t(duration),trimStart:0,trimEnd:0,params:{content:id,fontSize:5}}) as unknown as TimelineElement;
type Editor=ReturnType<typeof core.EditorCore.getInstance>;
function setup() {
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();writes=[];
	const a=scenes.buildDefaultScene({name:"A",isMain:true}),b={...scenes.buildDefaultScene({name:"B",isMain:false}),inMedia:true};
	a.tracks={...a.tracks,overlay:[{id:"a-row",name:"A",type:"text",elements:[clip("A",12)]}]} as unknown as SceneTracks;
	b.tracks={...b.tracks,overlay:[{id:"b-row",name:"B",type:"text",elements:[clip("B",8)]}]} as unknown as SceneTracks;
	const project={metadata:{id:"scene-view-save",name:"Test",duration:t(12),createdAt:new Date(0),updatedAt:new Date(0)},scenes:[a,b],currentSceneId:a.id,version:1,timelineModel:1,settings:{fps:FPS,canvasSize:{width:1280,height:720},background:{type:"color",color:"#000000"}}} as unknown as TProject;
	editor.project.setActiveProject({project});
	(editor.project as unknown as {isLoading:boolean}).isLoading=false;
	editor.scenes.setScenes({scenes:[a,b],activeSceneId:a.id});
	return {editor,a,b};
}
function recordView(editor:Editor,time:MediaTime,zoomLevel=2,scrollLeft=40){
	editor.playback.seek({time});editor.project.setTimelineViewState({viewState:{zoomLevel,scrollLeft,playheadTime:time}});
}
async function saveSnapshot(editor:Editor){
	expect(await editor.save.flush()).toBe(true);
	expect(writes.length).toBeGreaterThan(0);
	return writes[writes.length-1]!;
}
function coldProjection(serialized:SerializedProject){
	// Same deserialize/initialize/restore operations used by ProjectManager.loadProject and Timeline mount.
	// No actual browser storage or user data; all data came from the real serializer above.
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const project=storage.storageService.deserializeProject({serializedProject:serialized});
	editor.project.setActiveProject({project});editor.scenes.initializeScenes({scenes:project.scenes,currentSceneId:project.currentSceneId});
	const view=editor.project.getTimelineViewState();
	const ctrl=new zoom.ZoomController({initialZoom:view.zoomLevel,configRef:{current:{minZoom:.1,getContainerEl:()=>null,getTracksScrollEl:()=>null,getRulerScrollEl:()=>null,getCurrentPlayheadTime:()=>editor.playback.getCurrentTime(),seek:(time)=>editor.playback.seek({time}),setTimelineViewState:(viewState)=>editor.project.setTimelineViewState({viewState})}}});
	try{ctrl.restoreInitialPlayheadIfNeeded(view.playheadTime);return{sceneId:editor.scenes.getActiveScene().id,time:editor.playback.getCurrentTime(),view};}finally{ctrl.destroy();editor.save.stop();editor.audio.dispose();}
}

test("saved project returns to the visible timeline's own playhead after switching back, without another seek",async()=>{
	const {editor,a,b}=setup();
	try{
		recordView(editor,t(1));editor.scenes.rememberView(a.id,{zoom:2,scrollLeft:40});
		await editor.scenes.switchToScene({sceneId:b.id});recordView(editor,t(6));editor.scenes.rememberView(b.id,{zoom:2,scrollLeft:40});
		await editor.scenes.switchToScene({sceneId:a.id});expect(editor.playback.getCurrentTime()).toBe(t(1));
		const depth=editor.command.depth();const tracks=JSON.stringify(editor.scenes.getScenes());
		const serialized=await saveSnapshot(editor);expect(editor.command.depth()).toBe(depth);expect(JSON.stringify(editor.scenes.getScenes())).toBe(tracks);
		const cold=coldProjection(serialized);expect({storedScene:serialized.currentSceneId,storedView:serialized.timelineViewState,cold}).toEqual({storedScene:a.id,storedView:{zoomLevel:2,scrollLeft:40,playheadTime:t(1)},cold:{sceneId:a.id,time:t(1),view:{zoomLevel:2,scrollLeft:40,playheadTime:t(1)}}});
	}finally{editor.save.stop();editor.audio.dispose();}
});
test("a newly visited timeline saves its initial frame rather than the prior timeline's longer playhead",async()=>{
	const {editor,b}=setup();
	try{
		recordView(editor,t(10));await editor.scenes.switchToScene({sceneId:b.id});expect(editor.playback.getCurrentTime()).toBe(0 as MediaTime);
		const serialized=await saveSnapshot(editor);const cold=coldProjection(serialized);
		expect({storedScene:serialized.currentSceneId,storedTime:serialized.timelineViewState?.playheadTime,coldScene:cold.sceneId,coldTime:cold.time}).toEqual({storedScene:b.id,storedTime:t(0),coldScene:b.id,coldTime:t(0)});
	}finally{editor.save.stop();editor.audio.dispose();}
});
test("a subsequent actual target view write wins normally and preserves zoom/scroll",async()=>{
	const {editor,b}=setup();
	try{
		recordView(editor,t(5));await editor.scenes.switchToScene({sceneId:b.id});recordView(editor,t(2.5),3,81);
		const serialized=await saveSnapshot(editor),expected:TTimelineViewState={zoomLevel:3,scrollLeft:81,playheadTime:t(2.5)};
		expect(serialized.timelineViewState).toEqual(expected);expect(coldProjection(serialized)).toEqual({sceneId:b.id,time:t(2.5),view:expected});
	}finally{editor.save.stop();editor.audio.dispose();}
});


test("restored remembered playhead is clamped to an off-scene shortened timeline before serialization",async()=>{
	const {editor,a,b}=setup();
	try{
		recordView(editor,t(10));await editor.scenes.switchToScene({sceneId:b.id});recordView(editor,t(5));
		const changed={...a,tracks:{...a.tracks,overlay:[{...a.tracks.overlay[0]!,elements:[clip("A",3)]}]}} as typeof a;
		editor.scenes.setScenes({scenes:[changed,b]});
		await editor.scenes.switchToScene({sceneId:a.id});expect(editor.playback.getCurrentTime()).toBe(t(3));
		const serialized=await saveSnapshot(editor);expect(serialized.timelineViewState?.playheadTime).toBe(t(3));expect(coldProjection(serialized).time).toBe(t(3));
	}finally{editor.save.stop();editor.audio.dispose();}
});
test("same-scene metadata navigation does not force an unrelated playback seek into the saved view",async()=>{
	const {editor,a}=setup();
	try{
		recordView(editor,t(1),3,81);editor.playback.seek({time:t(2)});const before=editor.project.getTimelineViewState();
		await editor.scenes.switchToScene({sceneId:a.id});expect(editor.playback.getCurrentTime()).toBe(t(2));expect(editor.project.getTimelineViewState()).toEqual(before);
	}finally{editor.save.stop();editor.audio.dispose();}
});

function viewport(initial=0, width=1205, scrollWidth=1946){
	let left=initial;
	return {clientWidth:width,scrollWidth,get scrollLeft(){return left;},set scrollLeft(value:number){left=Math.max(0,Math.min(scrollWidth-width,value));}} as unknown as HTMLDivElement;
}
function actualZoom(editor:Editor,tracks:HTMLDivElement,ruler:HTMLDivElement,level:number){
	return new zoom.ZoomController({initialZoom:level,configRef:{current:{getSceneViewOwner:()=>({projectId:editor.project.getActiveOrNull()?.metadata.id??null,sessionRevision:editor.project.getSessionRevision(),sceneId:editor.scenes.getActiveSceneOrNull()?.id??null,activationRevision:editor.scenes.getActivationRevision()}),minZoom:1.0041666666666667,getContainerEl:()=>null,getTracksScrollEl:()=>tracks,getRulerScrollEl:()=>ruler,getCurrentPlayheadTime:()=>editor.playback.getCurrentTime(),seek:(time)=>editor.playback.seek({time}),setTimelineViewState:(viewState)=>editor.project.setTimelineViewState({viewState})}}});
}
function coldViewportProjection(serialized:SerializedProject){
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const project=storage.storageService.deserializeProject({serializedProject:serialized});editor.project.setActiveProject({project});editor.scenes.initializeScenes({scenes:project.scenes,currentSceneId:project.currentSceneId});
	const view=editor.project.getTimelineViewState(),tracks=viewport(),ruler=viewport(),ctrl=actualZoom(editor,tracks,ruler,view.zoomLevel);
	try{ctrl.restoreInitialPlayheadIfNeeded(view.playheadTime);ctrl.restoreInitialScrollIfNeeded(view.scrollLeft);return{time:editor.playback.getCurrentTime(),zoom:ctrl.zoomLevel,scrollLeft:tracks.scrollLeft,rulerLeft:ruler.scrollLeft};}finally{ctrl.destroy();editor.save.stop();editor.audio.dispose();}
}

function fakeFrames(){
	const beforeRequest=Object.getOwnPropertyDescriptor(globalThis,"requestAnimationFrame"),beforeCancel=Object.getOwnPropertyDescriptor(globalThis,"cancelAnimationFrame");
	let id=0;const callbacks=new Map<number,FrameRequestCallback>();
	Object.defineProperty(globalThis,"requestAnimationFrame",{configurable:true,value:(fn:FrameRequestCallback)=>{callbacks.set(++id,fn);return id;}});
	Object.defineProperty(globalThis,"cancelAnimationFrame",{configurable:true,value:(key:number)=>callbacks.delete(key)});
	return {pending:()=>callbacks.size,fire:()=>{for(const [key,fn] of [...callbacks]){callbacks.delete(key);fn(16);}},restore:()=>{if(beforeRequest)Object.defineProperty(globalThis,"requestAnimationFrame",beforeRequest);else Reflect.deleteProperty(globalThis,"requestAnimationFrame");if(beforeCancel)Object.defineProperty(globalThis,"cancelAnimationFrame",beforeCancel);else Reflect.deleteProperty(globalThis,"cancelAnimationFrame");}};
}

test("immediate Save after the scene's restored viewport writes the actual visible scroll, not the zoom anchor",async()=>{
	const {editor,a,b}=setup();const parentZoom=3.8158333333333334,childZoom=1.0041666666666667;
	const tracks=viewport(),ruler=viewport(),ctrl=actualZoom(editor,tracks,ruler,childZoom),frames=fakeFrames();
	try{
		recordView(editor,t(1),parentZoom,0);editor.scenes.rememberView(a.id,{zoom:parentZoom,scrollLeft:0});
		await editor.scenes.switchToScene({sceneId:b.id});recordView(editor,t(4),childZoom,0);
		await editor.scenes.switchToScene({sceneId:a.id});const remembered=editor.scenes.viewOf(a.id)!;
		ctrl.setZoomLevel(remembered.zoom);let applied=-1;ctrl.scheduleSceneScroll({scrollLeft:remembered.scrollLeft,onApplied:(actual)=>{applied=actual;}});ctrl.applyZoomLayout(ctrl.zoomLevel);
		const anchored=editor.project.getTimelineViewState().scrollLeft;expect(anchored).toBeGreaterThan(100);
		// Same scene restoration frame, now through the real owner's saved viewport helper.
		frames.fire();ctrl.saveScrollPosition(); // actual DOM onScroll can still queue its ordinary debounce
		expect({tracks:tracks.scrollLeft,ruler:ruler.scrollLeft,applied}).toEqual({tracks:0,ruler:0,applied:0});
		const stored=await saveSnapshot(editor);ctrl.destroy();const cold=coldViewportProjection(stored);
		expect({storedView:stored.timelineViewState,cold}).toEqual({storedView:{zoomLevel:parentZoom,scrollLeft:0,playheadTime:t(1)},cold:{time:t(1),zoom:parentZoom,scrollLeft:0,rulerLeft:0}});
	}finally{ctrl.destroy();frames.restore();editor.save.stop();editor.audio.dispose();}
});


test("stale scene scroll frame cannot affect A→B→A, even though original scene ID returns",async()=>{
	const {editor,a,b}=setup(),tracks=viewport(),ruler=viewport(),ctrl=actualZoom(editor,tracks,ruler,2),frames=fakeFrames();
	try{
		recordView(editor,t(1),2,0);let applied=0;ctrl.scheduleSceneScroll({scrollLeft:300,onApplied:()=>{applied++;}});
		await editor.scenes.switchToScene({sceneId:b.id});await editor.scenes.switchToScene({sceneId:a.id});recordView(editor,t(2),2,0);const saved=editor.project.getTimelineViewState();
		frames.fire();expect({view:editor.project.getTimelineViewState(),scroll:tracks.scrollLeft,ruler:ruler.scrollLeft,applied}).toEqual({view:saved,scroll:0,ruler:0,applied:0});
	}finally{ctrl.destroy();frames.restore();editor.save.stop();editor.audio.dispose();}
});
test("newest scheduled restore wins, stores browser-clamped scroll and cancels on destroy",()=>{
	const {editor}=setup(),tracks=viewport(),ruler=viewport(),ctrl=actualZoom(editor,tracks,ruler,2),frames=fakeFrames();
	try{
		recordView(editor,t(2),2,0);let applied:number[]=[];ctrl.scheduleSceneScroll({scrollLeft:100,onApplied:(left)=>applied.push(left)});ctrl.scheduleSceneScroll({scrollLeft:10000,onApplied:(left)=>applied.push(left)});expect(frames.pending()).toBe(1);frames.fire();
		expect({view:editor.project.getTimelineViewState(),applied,tracks:tracks.scrollLeft,ruler:ruler.scrollLeft}).toEqual({view:{zoomLevel:2,scrollLeft:741,playheadTime:t(2)},applied:[741],tracks:741,ruler:741});
		ctrl.scheduleSceneScroll({scrollLeft:0});ctrl.destroy();expect(frames.pending()).toBe(0);frames.fire();expect(editor.project.getTimelineViewState().scrollLeft).toBe(741);
	}finally{ctrl.destroy();frames.restore();editor.save.stop();editor.audio.dispose();}
});
test("ordinary wheel-scroll saving still uses its existing debounce",async()=>{
	const {editor}=setup(),tracks=viewport(),ruler=viewport(),ctrl=actualZoom(editor,tracks,ruler,2);
	try{recordView(editor,t(2),2,0);tracks.scrollLeft=80;ctrl.saveScrollPosition();expect(editor.project.getTimelineViewState().scrollLeft).toBe(0);await new Promise(resolve=>setTimeout(resolve,350));expect(editor.project.getTimelineViewState()).toEqual({zoomLevel:2,scrollLeft:80,playheadTime:t(2)});}finally{ctrl.destroy();editor.save.stop();editor.audio.dispose();}
});


test("queued scene restore cannot write another project that happens to reuse the same scene IDs",()=>{
	const {editor}=setup(),tracks=viewport(),ruler=viewport(),ctrl=actualZoom(editor,tracks,ruler,2),frames=fakeFrames();
	try{
		recordView(editor,t(2),2,0);ctrl.scheduleSceneScroll({scrollLeft:400});const old=editor.project.getActive()!;
		const view={zoomLevel:3,scrollLeft:81,playheadTime:t(5)};editor.project.setActiveProject({project:{...old,metadata:{...old.metadata,id:"fresh-project"},timelineViewState:view}});editor.playback.seek({time:t(5)});
		frames.fire();expect({view:editor.project.getTimelineViewState(),tracks:tracks.scrollLeft,ruler:ruler.scrollLeft}).toEqual({view,tracks:0,ruler:0});
	}finally{ctrl.destroy();frames.restore();editor.save.stop();editor.audio.dispose();}
});
