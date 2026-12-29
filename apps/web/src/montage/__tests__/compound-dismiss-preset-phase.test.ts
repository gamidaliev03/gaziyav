import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { GraphicElement, SceneTracks, TScene, TimelineElement } from "@/timeline/types";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { MediaTime } from "@/wasm";
await installOpenCutWasm();
const { TICKS_PER_SECOND: T }=await import("@/wasm");
const { COMPOSITION_DEF, configureTimebase, flattenCompositions }=await import("@/montage/flatten");
const { buildScene }=await import("@/services/renderer/scene-builder");
const { resolveRenderTree }=await import("@/services/renderer/resolve");
const { GraphicNode }=await import("@/services/renderer/nodes/graphic-node");
configureTimebase(T);
const tick=(s:number)=>Math.round(s*T) as MediaTime;
const canvas={width:1280,height:720},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const graphic=(id:string,length:number,params:GraphicElement["params"]={}):GraphicElement=>({id,name:id,type:"graphic",definitionId:"rectangle",startTime:tick(0),duration:tick(length),trimStart:tick(0),trimEnd:tick(0),params});
const holder=(id:string,sceneId:string,speed:number,length:number,start=0,trim=0,params:GraphicElement["params"]={}):GraphicElement=>({...graphic(id,length,{sceneId,alpha:true,compound:true,"compound.rate":speed,...params}),definitionId:COMPOSITION_DEF,startTime:tick(start),trimStart:tick(trim)});
const tracks=(id:string,elements:GraphicElement[]):SceneTracks=>({overlay:[],main:{id,name:id,type:"video",muted:false,hidden:false,elements},audio:[]});
const scene=(id:string,elements:GraphicElement[]):TScene=>({id,name:id,isMain:false,nested:true,tracks:tracks(id,elements),bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)});
async function stateAt(flat:SceneTracks,current:number,isPreview:boolean) {
 const root=buildScene({tracks:flat,canvasSize:canvas,mediaAssets:[],duration:tick(20),background:{type:"color",color:"#000000"},isPreview});
 const result=await resolveRenderTree({node:root,renderer,time:tick(current),strict:!isPreview});expect(result.issues).toEqual([]);
 const node=root.children.find(n=>n instanceof GraphicNode&&n.params.elementId==="shape") as InstanceType<typeof GraphicNode>;expect(node.resolved).toBeDefined();
 const r=node.resolved!;return [r.opacity,r.transform.scaleX,r.transform.scaleY,r.transform.position.x,r.transform.position.y,r.transform.rotate];
}
const presets={fill:"#777777",opacity:.8,"anim.in":"fade","anim.inDuration":1.7,"anim.inDelay":.2,"anim.out":"fade","anim.outDuration":1.5,"anim.loop":"pulse"};

const { EditorCore }=await import("@/core");
const { dismissCompoundClips }=await import("@/timeline/compound");
const { storageService }=await import("@/services/storage/service");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
function editorWith(shape:GraphicElement,compound:GraphicElement,fps=30) {
 const child=scene("inner",[shape]),root={...scene("root",[compound]),isMain:true,nested:false},scenes=[root,child];
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes,currentSceneId:"root",settings:{fps:{numerator:fps,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes,activeSceneId:"root"});editor.selection.setSelectedElements({elements:[{trackId:root.tracks.main.id,elementId:compound.id}]});return {editor,root,scenes};
}
for(const {rate,head,tail,fps,offGrid} of [{rate:2,head:.5,tail:.5,fps:30,offGrid:false},{rate:.5,head:0,tail:0,fps:24,offGrid:false},{rate:1,head:.75,tail:0,fps:30,offGrid:true}]) test(`Dismiss retains appearance in actual preview/strict ${rate}× trim=${head},${tail},fps=${fps}`,async()=>{
 const shape={...graphic("shape",4,presets),animations:{"transform.positionX":{keys:[{id:"pos0",time:tick(0),value:15,segmentToNext:"linear",tangentMode:"flat"},{id:"pos1",time:tick(4),value:60,segmentToNext:"linear",tangentMode:"flat"}]},"anim.opacity":{keys:[{id:"a",time:tick(0),value:.75,segmentToNext:"linear",tangentMode:"flat"},{id:"b",time:tick(4),value:.95,segmentToNext:"linear",tangentMode:"flat"}]}}} as GraphicElement;
 const compound=holder("outer","inner",rate,(4-head-tail)/rate,offGrid?5.013:5,head/rate);const {editor,root,scenes}=editorWith(shape,compound,fps),original=JSON.stringify(scenes.map(s=>s.tracks));
 const initial=flattenCompositions({tracks:root.tracks,scenes,fps}).tracks;
 const times=Array.from({length:Math.ceil((4-head-tail)/rate*fps)+2},(_,i)=>Math.ceil(compound.startTime/T*fps)/fps+i/fps).filter(t=>tick(t)<compound.startTime+compound.duration);
 const before:number[][]=[];for(const t of times)before.push(await stateAt(initial,t,true));
 expect(dismissCompoundClips(editor)).toBe("done");const actual=editor.scenes.getActiveScene().tracks,restored=actual.main.elements[0];expect(restored.id).toBe("shape");expect(restored.startTime).toBe(compound.startTime);expect(restored.duration).toBe(compound.duration);
 let max=[0,0,0,0,0,0];for(const preview of [true,false])for(let i=0;i<times.length;i++){const actualFrame=await stateAt(actual,times[i],preview);actualFrame.forEach((v,c)=>max[c]=Math.max(max[c],Math.abs(v-before[i][c])));}
 console.log(`Dismiss ${rate}× ${fps}fps actual max=${max}`);expect(max[0]).toBeLessThanOrEqual(.0011);expect(max[1]).toBeLessThanOrEqual(.00011);expect(max[2]).toBeLessThanOrEqual(.00011);expect(max[3]).toBeLessThanOrEqual(.021);expect(max[4]).toBeLessThanOrEqual(.021);expect(max[5]).toBeLessThanOrEqual(.0051);
 expect(Object.keys(restored.params).some(k=>k.startsWith("render.presetClock."))).toBe(false);expect(restored.params["anim.in"]).toBe("none");expect(restored.params["anim.out"]).toBe("none");expect(restored.params["anim.loop"]).toBe("none");expect(restored.animations?.opacity).toBeDefined();expect(restored.animations?.["transform.scaleX"]).toBeDefined();expect(restored.animations?.["anim.opacity"]).toBeUndefined();
 const expectedPosition=[...initial.main.elements,...initial.overlay.flatMap(t=>t.elements as TimelineElement[])].find(e=>e.id==="shape")!.animations?.["transform.positionX"];expect(restored.animations?.["transform.positionX"]).toEqual(expectedPosition);
 const material=JSON.stringify(editor.scenes.getActiveScene().tracks);editor.command.undo();expect(JSON.stringify(editor.scenes.getScenes().map(s=>s.tracks))).toBe(original);editor.command.redo();expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(material);
});

test("ordinary unchanged Dismiss preserves editable preset rather than baking",()=>{
 const shape=graphic("shape",4,presets),compound=holder("outer","inner",1,4,5),{editor}=editorWith(shape,compound);
 expect(dismissCompoundClips(editor)).toBe("done");const restored=editor.scenes.getActiveScene().tracks.main.elements[0];expect(restored.params["anim.in"]).toBe("fade");expect(restored.params["anim.loop"]).toBe("pulse");expect(restored.animations).toBeUndefined();
});

test("over-budget preset materialization refuses before any edit/history mutation",()=>{
 const shape=graphic("shape",1200,presets),compound=holder("outer","inner",2,600,5),{editor}=editorWith(shape,compound),original=JSON.stringify(editor.scenes.getScenes()),depth=editor.command.depth();
 expect(dismissCompoundClips(editor)).toBe("timing");expect(JSON.stringify(editor.scenes.getScenes())).toBe(original);expect(editor.command.depth()).toBe(depth);expect(editor.selection.getSelectedElements()[0].elementId).toBe("outer");
});
