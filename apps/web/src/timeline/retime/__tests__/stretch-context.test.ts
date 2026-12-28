import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let stretch: typeof import("../stretch-controller");
beforeAll(async()=>{
	await installOpenCutWasm();core=await import("@/core");scenes=await import("@/timeline/scenes");stretch=await import("../stretch-controller");
});
const S=120000,FPS={numerator:25,denominator:1};
const clip=(id:string,duration:number)=>({id,type:"video",name:id,mediaId:"media-"+id,startTime:0,duration,trimStart:0,trimEnd:0,sourceDuration:duration,params:{}}) as unknown as Extract<TimelineElement,{type:"video"}>;

type Fixture={editor:ReturnType<typeof core.EditorCore.getInstance>,controller:InstanceType<typeof stretch.RateStretchController>,aId:string,bId:string,initialA:SceneTracks,initialB:SceneTracks,depth:number,attributes:Set<string>,fire:(type:string,x:number)=>void};
async function withStretch(run:(fixture:Fixture)=>Promise<void>){
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const a=scenes.buildDefaultScene({name:"A",isMain:true}),b=scenes.buildDefaultScene({name:"B",isMain:false});
	const element={...clip("a",4*S),isSourceAudioEnabled:false},other=clip("b",5*S);
	const sound={...element,id:"a-sound",type:"audio",sourceType:"upload",detachedFrom:element.id};
	a.tracks={...a.tracks,main:{...a.tracks.main,elements:[element]},audio:[{id:"audio-a",name:"Linked audio",type:"audio",elements:[sound]}]} as unknown as SceneTracks;
	b.tracks={...b.tracks,main:{...b.tracks.main,elements:[other]}};
	const project={metadata:{id:"stretch-context",name:"Stretch context",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[a,b],currentSceneId:a.id,version:1,settings:{fps:FPS,canvasSize:{width:1280,height:720},background:{type:"color",color:"#000000"}}} as unknown as TProject;
	editor.project.setActiveProject({project});editor.scenes.setScenes({scenes:[a,b],activeSceneId:a.id});editor.command.isRippleEnabled=false;editor.command.linkage={enabled:true,kinds:["audio"]};
	const initialA=editor.scenes.getActiveScene().tracks,initialB=b.tracks,depth=editor.command.depth();
	const oldDoc=globalThis.document,attributes=new Set<string>();
	const target=Object.assign(new EventTarget(),{documentElement:{setAttribute(name:string){attributes.add(name);},removeAttribute(name:string){attributes.delete(name);},toggleAttribute(){}}});
	const controller=new stretch.RateStretchController({current:{editor,getZoomLevel:()=>1,getScrollLeft:()=>0,isSnapping:()=>false}});
	const fire=(type:string,x:number)=>target.dispatchEvent(Object.assign(new Event(type),{clientX:x,clientY:10,buttons:type==="mouseup"?0:1}));
	try {
		(globalThis as unknown as {document:unknown}).document=target;
		expect(controller.start({event:{button:0,clientX:200,stopPropagation(){},preventDefault(){}} as never,element,track:initialA.main,side:"right"})).toBe(true);
		fire("mousemove",250);expect(controller.isActive).toBe(true);
		const held=editor.timeline.getPreviewTracks()!;
		expect(Number(held.main.elements[0].duration)).toBe(5*S);expect(Number(held.audio[0].elements[0].duration)).toBe(5*S);
		expect(editor.scenes.getActiveScene().tracks).toBe(initialA);expect(editor.command.depth()).toBe(depth);
		await run({editor,controller,aId:a.id,bId:b.id,initialA,initialB,depth,attributes,fire});
	}finally{controller.destroy();if(oldDoc===undefined)delete(globalThis as unknown as {document?:unknown}).document;else(globalThis as unknown as {document:unknown}).document=oldDoc;}
}

for(const back of [false,true]){
	test(`held Rate Stretch is cancelled immediately on A→B${back?"→A":""}; stale release cannot retime either scene`,async()=>{
		await withStretch(async({editor,controller,aId,bId,initialA,initialB,depth,attributes,fire})=>{
			await editor.scenes.switchToScene({sceneId:bId});
			const endedAtSwitch=!controller.isActive,endedMarker=!attributes.has("data-rate-drag"),endedGlobal=!stretch.isStretching();
			if(back)await editor.scenes.switchToScene({sceneId:aId});
			fire("mousemove",260);const unchangedPreview=editor.timeline.getPreviewTracks()===editor.scenes.getActiveScene().tracks;fire("mouseup",270);
			const observed={endedAtSwitch,endedMarker,endedGlobal,unchangedPreview,afterA:editor.scenes.getScenes().find(s=>s.id===aId)!.tracks,afterB:editor.scenes.getScenes().find(s=>s.id===bId)!.tracks,history:editor.command.depth()-depth};
			expect(observed).toEqual({endedAtSwitch:true,endedMarker:true,endedGlobal:true,unchangedPreview:true,afterA:initialA,afterB:initialB,history:0});
		});
	});
}

test("same-project metadata update leaves active Rate Stretch intact, exact linked preview commits once and Undo restores",async()=>{
	await withStretch(async({editor,controller,initialA,initialB,bId,depth,fire})=>{
		const p=editor.project.getActive()!;editor.project.setActiveProject({project:{...p,metadata:{...p.metadata,name:"Same project renamed"}}});
		expect(controller.isActive).toBe(true);const held=editor.timeline.getPreviewTracks()!;
		fire("mouseup",250);const committed=editor.scenes.getActiveScene().tracks;
		expect(committed).toEqual(held);expect(editor.command.depth()).toBe(depth+1);
		expect(editor.scenes.getScenes().find(s=>s.id===bId)!.tracks).toEqual(initialB);
		editor.command.undo();expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	});
});
