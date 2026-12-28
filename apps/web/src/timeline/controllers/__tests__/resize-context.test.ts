import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { GroupResizeUpdate } from "@/timeline/group-resize";
import type { LegacyTrim } from "@/timeline/trim/legacy-watch";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let resize: typeof import("@/timeline/controllers/resize-controller");
let preview: typeof import("@/timeline/group-resize/preview");
let legacy: typeof import("@/timeline/trim/legacy-watch");
beforeAll(async()=>{
	await installOpenCutWasm();
	core=await import("@/core");scenes=await import("@/timeline/scenes");
	resize=await import("@/timeline/controllers/resize-controller");
	preview=await import("@/timeline/group-resize/preview");
	legacy=await import("@/timeline/trim/legacy-watch");
});
const S=120000,FPS={numerator:25,denominator:1};
const clip=(id:string,duration:number)=>({id,type:"video",name:id,mediaId:"media-"+id,startTime:0,duration,trimStart:0,trimEnd:4*S,sourceDuration:duration+4*S,params:{}}) as unknown as Extract<TimelineElement,{type:"video"}>;

async function withTrim(run:(fixture:{editor:ReturnType<typeof core.EditorCore.getInstance>,controller:InstanceType<typeof resize.ResizeController>,aId:string,bId:string,initialA:SceneTracks,initialB:SceneTracks,depth:number,legacyEvents:(LegacyTrim|null)[],fire:(type:string,x:number)=>void})=>Promise<void>) {
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const a=scenes.buildDefaultScene({name:"A",isMain:true}),b=scenes.buildDefaultScene({name:"B",isMain:false});
	const element=clip("a",4*S),other=clip("b",5*S);
	a.tracks={...a.tracks,main:{...a.tracks.main,elements:[element]}};b.tracks={...b.tracks,main:{...b.tracks.main,elements:[other]}};
	const project={metadata:{id:"resize-context",name:"Resize context",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[a,b],currentSceneId:a.id,version:1,settings:{fps:FPS,canvasSize:{width:1280,height:720},background:{type:"color",color:"#000000"}}} as unknown as TProject;
	editor.project.setActiveProject({project});editor.scenes.setScenes({scenes:[a,b],activeSceneId:a.id});
	editor.command.isRippleEnabled=false;
	const initialA=editor.scenes.getActiveScene().tracks,initialB=b.tracks,depth=editor.command.depth();
	const oldDoc=globalThis.document,target=new EventTarget();
	const legacyEvents:(LegacyTrim|null)[]=[];const unwatch=legacy.legacyTrim.watch(event=>legacyEvents.push(event));
	// Same production lifecycle snapshot and adapter callbacks as useTimelineResize.
	const config={context:{
		getSnapshot:()=>({projectId:editor.project.getActiveOrNull()?.metadata.id??null,sessionRevision:editor.project.getSessionRevision(),sceneId:editor.scenes.getActiveSceneOrNull()?.id??null}),
		subscribe:(listener:()=>void)=>{const p=editor.project.subscribe(listener),s=editor.scenes.subscribe(listener);return()=>{p();s();};},
	},zoomLevel:1,snappingEnabled:false,isShiftHeld:()=>false,getSceneTracks:()=>editor.scenes.getActiveScene().tracks,getCurrentPlayheadTime:()=>editor.playback.getCurrentTime(),getActiveProjectFps:()=>editor.project.getActive()?.settings.fps??null,getRippleTrackId:()=>null,
		get selectedElements(){return editor.selection.getSelectedElements();},discardPreview:()=>editor.timeline.discardPreview(),
		previewElements:(updates:GroupResizeUpdate[])=>editor.timeline.previewElements({updates:preview.buildTrimPreviewUpdates(editor.scenes.getActiveScene().tracks,updates)}),
		commitElements:(updates:GroupResizeUpdate[])=>editor.timeline.updateElements({updates:updates.map(({trackId,elementId,patch})=>({trackId,elementId,patch:patch as Partial<TimelineElement>}))}),
	};
	const controller=new resize.ResizeController({configRef:{current:config}});
	const fire=(type:string,x:number)=>target.dispatchEvent(Object.assign(new Event(type),{clientX:x,clientY:10,buttons:type==="mouseup"?0:1}));
	try {
		(globalThis as unknown as {document:unknown}).document=target;
		controller.onResizeStart({event:{button:0,clientX:200,stopPropagation(){},preventDefault(){}} as never,element,track:initialA.main,side:"right"});
		fire("mousemove",150);expect(controller.isResizing).toBe(true);
		expect(Number(editor.timeline.getPreviewTracks()!.main.elements[0].duration)).toBe(3*S);
		expect(editor.scenes.getActiveScene().tracks).toBe(initialA);expect(editor.command.depth()).toBe(depth);
		await run({editor,controller,aId:a.id,bId:b.id,initialA,initialB,depth,fire,legacyEvents});
	}finally{controller.destroy();unwatch(); if(oldDoc===undefined)delete(globalThis as unknown as {document?:unknown}).document;else(globalThis as unknown as {document:unknown}).document=oldDoc;}
}

for(const back of [false,true]){
	test(`held classic trim is cancelled when switching A→B${back?"→A":""}; later move/release cannot enter history or modify either scene`,async()=>{
		await withTrim(async({editor,controller,aId,bId,initialA,initialB,depth,fire,legacyEvents})=>{
			await editor.scenes.switchToScene({sceneId:bId});
			const endedAtSwitch=!controller.isResizing,endedPreview=legacyEvents.at(-1)===null;
			if(back)await editor.scenes.switchToScene({sceneId:aId});
			fire("mousemove",140);const unchangedPreview=editor.timeline.getPreviewTracks()===editor.scenes.getActiveScene().tracks;fire("mouseup",130);
			const observed={endedAtSwitch,endedPreview,unchangedPreview,afterA:editor.scenes.getScenes().find(s=>s.id===aId)!.tracks,afterB:editor.scenes.getScenes().find(s=>s.id===bId)!.tracks,history:editor.command.depth()-depth};
			expect(observed).toEqual({endedAtSwitch:true,endedPreview:true,unchangedPreview:true,afterA:initialA,afterB:initialB,history:0});
		});
	});
}

test("same-project metadata update does not cancel an ordinary held trim; exact preview commits once and Undo restores",async()=>{
	await withTrim(async({editor,controller,initialA,initialB,bId,depth,fire})=>{
		const p=editor.project.getActive()!;editor.project.setActiveProject({project:{...p,metadata:{...p.metadata,name:"Still the same project"}}});
		expect(controller.isResizing).toBe(true);fire("mousemove",125);
		const held=editor.timeline.getPreviewTracks()!;expect(Number(held.main.elements[0].duration)).toBe(Math.round(2.52*S));
		fire("mouseup",125);expect(editor.scenes.getActiveScene().tracks).toEqual(held);expect(editor.command.depth()).toBe(depth+1);
		expect(editor.scenes.getScenes().find(s=>s.id===bId)!.tracks).toEqual(initialB);
		editor.command.undo();expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	});
});
