import { afterAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { SceneTracks, TextElement, TScene } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
await installOpenCutWasm();
// Only font measurement is synthetic; actual text-node resolve produces the paint
// descriptor passed to drawStyledTextLayout for preview and strict export.
const originalCanvas=globalThis.OffscreenCanvas;
if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:class {width=1;height=1;getContext(){return {font:"",measureText(s:string){return {width:s.length*12,actualBoundingBoxAscent:10,actualBoundingBoxDescent:3,actualBoundingBoxLeft:0,actualBoundingBoxRight:s.length*12,fontBoundingBoxAscent:10,fontBoundingBoxDescent:3};},save(){},restore(){}};}}});
afterAll(()=>{if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:originalCanvas});});
const { EditorCore }=await import("@/core");
const { storageService }=await import("@/services/storage/service");
const { buildScene }=await import("@/services/renderer/scene-builder");
const { resolveRenderTree }=await import("@/services/renderer/resolve");
const { TextNode }=await import("@/services/renderer/nodes/text-node");
const { resolveAnimationPathValueAtTime }=await import("@/animation/resolve");
const { getElementParam }=await import("@/params/registry");
const { buildRuns }=await import("@/text/primitives");
const { wordPopScale }=await import("@/animation/presets");
const { isCaptionElement }=await import("@/subtitles/apply-style");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
const T=120000,tick=(s:number)=>Math.round(s*T) as MediaTime;
const canvas={width:1280,height:720},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const params={content:"ONE TWO THREE FOUR",fontSize:8,fontFamily:"Arial",color:"#ffffff","caption.style":"cc-pop-up","caption.words":"0 1 2 3","highlight.mode":"pop","highlight.color":"#00ff00","highlight.scale":1,"highlight.index":-1,"box.width":0,"box.maxLines":0,"box.autoFit":false};
function fixture() {
 const caption:TextElement={id:"caption",name:"Synthetic",type:"text",startTime:tick(2),duration:tick(4),trimStart:tick(0),trimEnd:tick(0),params};
 const tracks:SceneTracks={overlay:[{id:"text-track",name:"Text",type:"text",elements:[caption],hidden:false}],main:{id:"main",name:"Main",type:"video",muted:false,hidden:false,elements:[]},audio:[]};
 const scene:TScene={id:"root",name:"Root",isMain:true,nested:false,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)};
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:"root",settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[scene],activeSceneId:"root"});
 const ref={trackId:"text-track",elementId:"caption"};const read=()=>editor.scenes.getActiveScene().tracks.overlay[0].elements[0] as TextElement;
 const resolve=async(t:number,preview:boolean)=>{
  const tree=buildScene({tracks:editor.scenes.getActiveScene().tracks,canvasSize:canvas,mediaAssets:[],duration:tick(14),background:{type:"color",color:"#000000"},isPreview:preview});
  const result=await resolveRenderTree({node:tree,renderer,time:tick(read().startTime/T+t),strict:!preview});expect(result.issues).toEqual([]);
  const node=tree.children.find(n=>n instanceof TextNode) as InstanceType<typeof TextNode>;expect(node.resolved?.paint).toBeDefined();const state=node.resolved!,runs=buildRuns({layout:state.measuredText,style:state.paint!,baseFill:state.textColor});return {highlight:state.paint!.highlight,runs};
 };
 const set=(patch:TextElement["params"])=>editor.timeline.updateElements({updates:[{...ref,patch:{params:{...read().params,...patch}}}]});
 const animate=()=>editor.timeline.upsertKeyframes({keyframes:[{...ref,propertyPath:"highlight.scale",time:tick(0),value:1},{...ref,propertyPath:"highlight.scale",time:tick(3),value:2.5}]});
 return {editor,caption,ref,read,resolve,set,animate};
}
const localScale=(e:TextElement,t:number)=>resolveAnimationPathValueAtTime({animations:e.animations,propertyPath:"highlight.scale",localTime:tick(t),fallbackValue:Number(e.params["highlight.scale"])});
const words=["ONE","TWO","THREE","FOUR"];
async function verify(f:ReturnType<typeof fixture>,times:readonly number[],mode:"pop"|"color"="pop") {
 for(const t of times)for(const preview of [true,false]){
  const got=await f.resolve(t,preview),index=Math.min(3,Math.floor(t)),age=t-index,want=localScale(f.read(),t)*(mode==="pop"?wordPopScale({age}):1);
  expect(got.highlight?.mode).toBe(mode);expect(got.highlight?.index).toBe(index);expect(got.highlight?.scale).toBeCloseTo(want,8);
  const active=got.runs.find(run=>run.text===words[index]);expect(active?.scale).toBeCloseTo(want,8);expect(active?.color).toBe("#00ff00");
  if(mode==="pop")expect(got.runs.length).toBe(index+1);else expect(got.runs.length).toBe(4);
  for(const run of got.runs)if(run!==active)expect(run.scale).toBe(1);
  if(index>0&&want>1){const prev=got.runs.find(run=>run.text===words[index-1])!;const originalGap=12;const renderedLeft=active!.x-active!.width*(want-1)/2;expect(renderedLeft-(prev.x+prev.width)).toBeCloseTo(originalGap,5);}
 }
}

test("caption Pop-up word scale uses the authored static value without altering default pop timing",async()=>{
 const f=fixture();expect(isCaptionElement(f.caption)).toBe(true);expect(getElementParam({element:f.caption,key:"highlight.scale"})?.keyframable).not.toBe(false);
 await verify(f,[0,.05,.1,.19,.5,1.1,3.2]);const original=JSON.stringify(f.read());f.set({"highlight.scale":2});const end=await f.resolve(.5,false);console.log("static Pop settled scale:",end.highlight?.scale,"expected 2; drawn run:",end.runs[0]?.scale);expect(end.highlight?.scale).toBe(2);await verify(f,[0,.05,.1,.19,.5,1.1,2.11,3.2]);
 f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);await verify(f,[0,.1,.5,3.2]);f.editor.command.redo();await verify(f,[0,.1,.5,3.2]);
});

test("caption Pop-up keyframed scale composes with entrance and preserved word timings at preview/export, move and Undo",async()=>{
 const f=fixture(),original=JSON.stringify(f.read());f.animate();const authored=JSON.stringify(f.read().animations),end=await f.resolve(3.2,false);console.log("keyed Pop settled scale:",end.highlight?.scale,"expected 2.5; drawn run:",end.runs.at(-1)?.scale);expect(end.highlight?.scale).toBe(2.5);
 const times=[0,.1,.6,1.07,1.8,2.12,3,3.2,3.9];await verify(f,times);
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{startTime:tick(6)}}]});expect(JSON.stringify(f.read().animations)).toBe(authored);await verify(f,times);f.editor.command.undo();await verify(f,times);
 f.set({"highlight.mode":"color"});await verify(f,times,"color");f.editor.command.undo();await verify(f,times);f.set({"highlight.mode":"none"});for(const preview of [true,false])expect((await f.resolve(3.2,preview)).highlight).toBeNull();expect(JSON.stringify(f.read().animations)).toBe(authored);f.editor.command.undo();await verify(f,times);
 f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);await verify(f,times);f.editor.command.redo();expect(JSON.stringify(f.read().animations)).toBe(authored);await verify(f,times);
});
