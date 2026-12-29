import { afterAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { SceneTracks, TextElement, TScene } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
await installOpenCutWasm();
// Only font measurement is synthetic; real EditorCore keys and the common
// TextNode resolver exercise both paint and wrapped layout in preview/export.
const originalCanvas=globalThis.OffscreenCanvas;
if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:class {width=1;height=1;getContext(){return {font:"",letterSpacing:"0px",measureText(s:string){const size=Number(/([\d.]+)px/.exec(this.font)?.[1]??64),width=s.length*12*size/64+Math.max(0,s.length-1)*parseFloat(this.letterSpacing);return {width,actualBoundingBoxAscent:10*size/64,actualBoundingBoxDescent:3*size/64,actualBoundingBoxLeft:0,actualBoundingBoxRight:width,fontBoundingBoxAscent:10*size/64,fontBoundingBoxDescent:3*size/64};},save(){},restore(){}};}}});
afterAll(()=>{if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:originalCanvas});});
const { EditorCore }=await import("@/core");
const { storageService }=await import("@/services/storage/service");
const { buildScene }=await import("@/services/renderer/scene-builder");
const { resolveRenderTree }=await import("@/services/renderer/resolve");
const { TextNode }=await import("@/services/renderer/nodes/text-node");
const { resolveAnimationPathValueAtTime }=await import("@/animation/resolve");
const { getElementParam }=await import("@/params/registry");
const { getVisibleElementWithBounds }=await import("@/preview/element-bounds");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
const T=120000,tick=(s:number)=>Math.round(s*T) as MediaTime;
const canvas={width:1280,height:720},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const fields={fontSize:[8,16],letterSpacing:[-2,12],lineHeight:[1.2,2]} as const;
const params={content:"TEST TEST\nTEST TEST",fontSize:8,letterSpacing:-2,lineHeight:1.2,fontFamily:"Arial",color:"#ffffff","box.width":40,"box.maxLines":0,"box.autoFit":false,"stroke.enabled":true,"stroke.color":"#333333","stroke.width":5,"gradient.enabled":true,"gradient.color":"#ff8000","shadow.enabled":true,"shadow.color":"#000000","shadow.blur":4,"shadow.offsetX":10,"shadow.offsetY":5};
function fixture() {
 const caption:TextElement={id:"caption",name:"Synthetic",type:"text",startTime:tick(2),duration:tick(4),trimStart:tick(0),trimEnd:tick(0),params};
 const tracks:SceneTracks={overlay:[{id:"text-track",name:"Text",type:"text",elements:[caption],hidden:false}],main:{id:"main",name:"Main",type:"video",muted:false,hidden:false,elements:[]},audio:[]};
 const scene:TScene={id:"root",name:"Root",isMain:true,nested:false,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)};
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:"root",settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[scene],activeSceneId:"root"});
 const ref={trackId:"text-track",elementId:"caption"};const read=()=>editor.scenes.getActiveScene().tracks.overlay[0].elements[0] as TextElement;
 const resolve=async(t:number,preview:boolean,element=read())=>{
  const tracks:SceneTracks={...editor.scenes.getActiveScene().tracks,overlay:[{id:"text-track",name:"Text",type:"text",elements:[element],hidden:false}]};
  const tree=buildScene({tracks,canvasSize:canvas,mediaAssets:[],duration:tick(14),background:{type:"color",color:"#000000"},isPreview:preview});
  const result=await resolveRenderTree({node:tree,renderer,time:tick(element.startTime/T+t),strict:!preview});expect(result.issues).toEqual([]);
  const node=tree.children.find(n=>n instanceof TextNode) as InstanceType<typeof TextNode>;expect(node.resolved?.paint).toBeDefined();return node.resolved!;
 };
 const animate=(names:readonly (keyof typeof fields)[]=Object.keys(fields) as (keyof typeof fields)[])=>editor.timeline.upsertKeyframes({keyframes:names.flatMap(propertyPath=>{const [a,b]=fields[propertyPath];return [{...ref,propertyPath,time:tick(0),value:a},{...ref,propertyPath,time:tick(3),value:b}]})});
 const bounds=(t:number,element=read())=>{
  // The editor asks document for a measurement context. In Bun only that
  // canvas is synthetic; getVisibleElementWithBounds is the real selector.
  const old=globalThis.document;
  if(!old) Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:{createElement:()=>new OffscreenCanvas(1,1)}});
  try {const hit=getVisibleElementWithBounds({tracks:{...editor.scenes.getActiveScene().tracks,overlay:[{id:"text-track",name:"Text",type:"text",elements:[element],hidden:false}]},selection:ref,currentTime:tick(element.startTime/T+t),canvasSize:canvas,mediaAssets:[]});expect(hit).not.toBeNull();return hit!.bounds;}
  finally{if(!old) Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:old});}
 };
 return {editor,caption,ref,read,resolve,animate,bounds};
}
const valueAt=(element:TextElement,key:keyof typeof fields,t:number)=>resolveAnimationPathValueAtTime({animations:element.animations,propertyPath:key,localTime:tick(t),fallbackValue:params[key]});
const baked=(element:TextElement,t:number):TextElement=>({...element,animations:undefined,params:{...element.params,...Object.fromEntries((Object.keys(fields) as (keyof typeof fields)[]).map(key=>[key,valueAt(element,key,t)]))}});
const layout=(state:NonNullable<InstanceType<typeof TextNode>["resolved"]>)=>({lines:state.measuredText.lines,scaledFontSize:state.measuredText.scaledFontSize,fontString:state.measuredText.fontString,letterSpacing:state.measuredText.letterSpacing,lineHeightPx:state.measuredText.lineHeightPx,lineWidths:state.measuredText.lineWidths,block:state.measuredText.block,visualRect:state.measuredText.visualRect,paint:state.paint});


for(const propertyPath of Object.keys(fields) as (keyof typeof fields)[]) test(`actual Inspector-keyed ${propertyPath} drives text geometry, wrapping and paint at the same authored frame`,async()=>{
 const f=fixture();expect(getElementParam({element:f.caption,key:propertyPath})?.keyframable).not.toBe(false);
 const base=await f.resolve(0,false),original=JSON.stringify(f.read());f.animate([propertyPath]);const authored=JSON.stringify(f.read().animations);
 const end=await f.resolve(3,false),sameTime=baked(f.read(),3),expected=await f.resolve(3,false,sameTime);
 console.log(propertyPath+" endpoint:",JSON.stringify({actual:{size:end.measuredText.scaledFontSize,spacing:end.measuredText.letterSpacing,line:end.measuredText.lineHeightPx,rect:end.measuredText.visualRect},expected:{size:expected.measuredText.scaledFontSize,spacing:expected.measuredText.letterSpacing,line:expected.measuredText.lineHeightPx,rect:expected.measuredText.visualRect}}));
 expect(layout(expected)).not.toEqual(layout(base));expect(layout(end)).toEqual(layout(expected));expect(f.bounds(3)).toEqual(f.bounds(3,sameTime));
 const check=async()=>{for(const t of [0,.5,1.5,3,3.9])for(const preview of [true,false]){const e=baked(f.read(),t),p=await f.resolve(t,preview),want=await f.resolve(t,preview,e);expect(layout(p)).toEqual(layout(want));expect(f.bounds(t)).toEqual(f.bounds(t,e));}};
 await check();
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{startTime:tick(6)}}]});expect(JSON.stringify(f.read().animations)).toBe(authored);await check();f.editor.command.undo();await check();
 f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);expect(layout(await f.resolve(3,false))).toEqual(layout(base));f.editor.command.redo();expect(JSON.stringify(f.read().animations)).toBe(authored);await check();
});

test("all keyed typography fields compose with auto-fit, wrapped text and authored clip time without modifying stored params",async()=>{
 const f=fixture();f.animate();const authored=JSON.stringify(f.read().animations);const props=JSON.stringify(f.read().params);for(const t of [0,.2,1.7,3])for(const preview of [true,false]){const e=baked(f.read(),t);expect(layout(await f.resolve(t,preview))).toEqual(layout(await f.resolve(t,preview,e)));}
 expect(JSON.stringify(f.read().params)).toBe(props);expect(JSON.stringify(f.read().animations)).toBe(authored);
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{params:{...f.read().params,"box.width":12,"box.autoFit":true,"box.maxLines":2}}}]});for(const t of [0,1.7,3])for(const preview of [true,false]){const e=baked(f.read(),t);expect(layout(await f.resolve(t,preview))).toEqual(layout(await f.resolve(t,preview,e)));expect(f.bounds(t)).toEqual(f.bounds(t,e));}expect(JSON.stringify(f.read().animations)).toBe(authored);f.editor.command.undo();expect(JSON.stringify(f.read().params)).toBe(props);expect(JSON.stringify(f.read().animations)).toBe(authored);
});
