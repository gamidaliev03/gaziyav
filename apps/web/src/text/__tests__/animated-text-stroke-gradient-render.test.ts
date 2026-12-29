import { afterAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { SceneTracks, TextElement, TScene } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
await installOpenCutWasm();
// Only font measurement is synthetic; real EditorCore keys and the common
// TextNode resolver exercise both paint and wrapped layout in preview/export.
const originalCanvas=globalThis.OffscreenCanvas;
if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:class {width=1;height=1;getContext(){return {font:"",measureText(s:string){const size=Number(/([\d.]+)px/.exec(this.font)?.[1]??64),width=s.length*12*size/64;return {width,actualBoundingBoxAscent:10*size/64,actualBoundingBoxDescent:3*size/64,actualBoundingBoxLeft:0,actualBoundingBoxRight:width,fontBoundingBoxAscent:10*size/64,fontBoundingBoxDescent:3*size/64};},save(){},restore(){}};}}});
afterAll(()=>{if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:originalCanvas});});
const { EditorCore }=await import("@/core");
const { storageService }=await import("@/services/storage/service");
const { buildScene }=await import("@/services/renderer/scene-builder");
const { resolveRenderTree }=await import("@/services/renderer/resolve");
const { TextNode }=await import("@/services/renderer/nodes/text-node");
const { resolveAnimationPathValueAtTime }=await import("@/animation/resolve");
const { getElementParam }=await import("@/params/registry");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
const T=120000,tick=(s:number)=>Math.round(s*T) as MediaTime;
const canvas={width:1280,height:720},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const fields={"stroke.color":["#ff0000aa","#0000ffcc"],"stroke.width":[2,60],"gradient.color":["#00ff00","#ff8000"]} as const;
const params={content:"TEST TEST TEST",fontSize:8,fontFamily:"Arial",color:"#ffffff","box.width":12,"box.maxLines":0,"box.autoFit":false,"stroke.enabled":true,"stroke.color":fields["stroke.color"][0],"stroke.width":2,"gradient.enabled":true,"gradient.color":fields["gradient.color"][0],"shadow.enabled":true,"shadow.color":"#333333","shadow.blur":4,"shadow.offsetX":10,"shadow.offsetY":5};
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
 return {editor,caption,ref,read,resolve,animate};
}
const valueAt=(element:TextElement,key:keyof typeof fields,t:number)=>resolveAnimationPathValueAtTime({animations:element.animations,propertyPath:key,localTime:tick(t),fallbackValue:params[key]});
const baked=(element:TextElement,t:number):TextElement=>({...element,animations:undefined,params:{...element.params,...Object.fromEntries((Object.keys(fields) as (keyof typeof fields)[]).map(key=>[key,valueAt(element,key,t)]))}});
const layout=(state:NonNullable<InstanceType<typeof TextNode>["resolved"]>)=>({lines:state.measuredText.lines,scaledFontSize:state.measuredText.scaledFontSize,visualRect:state.measuredText.visualRect});

test("actual Inspector-keyed Stroke width sets wrapping/auto-fit and paint with one local-time value",async()=>{
 const f=fixture();expect(getElementParam({element:f.caption,key:"stroke.width"})?.keyframable).not.toBe(false);
 const original=JSON.stringify(f.read()),start=await f.resolve(0,false),depth=f.editor.command.depth();f.animate(["stroke.width"]);expect(f.editor.command.depth()).toBe(depth+1);
 const authored=JSON.stringify(f.read().animations),end=await f.resolve(3,false),want=await f.resolve(3,false,baked(f.read(),3));
 console.log("stroke endpoint:",JSON.stringify({actual:{stroke:end.paint!.stroke,layout:layout(end)},expected:{stroke:want.paint!.stroke,layout:layout(want)}}));
 expect(start.measuredText.lines.length).toBe(2);expect(want.measuredText.lines.length).toBe(3);
 expect({paint:end.paint!.stroke,layout:layout(end)}).toEqual({paint:want.paint!.stroke,layout:layout(want)});
 const check=async()=>{for(const t of [0,1.5,3,3.9])for(const preview of [true,false]){const p=await f.resolve(t,preview),want=await f.resolve(t,preview,baked(f.read(),t));expect(p.paint!.stroke).toEqual(want.paint!.stroke);expect(layout(p)).toEqual(layout(want));expect(p.paint!.shadow).toEqual(start.paint!.shadow);}};
 await check();
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{startTime:tick(6),params:{...f.read().params,"box.autoFit":true,"box.maxLines":1}}}]});expect(JSON.stringify(f.read().animations)).toBe(authored);await check();
 const fit0=await f.resolve(0,false),fit3=await f.resolve(3,false);expect(fit3.measuredText.scaledFontSize).toBeLessThan(fit0.measuredText.scaledFontSize);
 f.editor.command.undo();await check();
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{params:{...f.read().params,"stroke.enabled":false}}}]});for(const preview of [true,false]){const p=await f.resolve(3,preview);expect(p.paint!.stroke).toBeNull();expect(p.measuredText.lines.length).toBe(start.measuredText.lines.length);}expect(JSON.stringify(f.read().animations)).toBe(authored);f.editor.command.undo();await check();
 f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);expect(layout(await f.resolve(3,false))).toEqual(layout(start));f.editor.command.redo();expect(JSON.stringify(f.read().animations)).toBe(authored);await check();
});

test("actual Inspector-keyed Stroke and Gradient colors follow RGBA value on the authored local clock, including bypass and Undo/Redo",async()=>{
 const f=fixture();for(const key of ["stroke.color","gradient.color"])expect(getElementParam({element:f.caption,key})?.keyframable).not.toBe(false);
 const base=await f.resolve(3,false),original=JSON.stringify(f.read());f.animate(["stroke.color","gradient.color"]);const authored=JSON.stringify(f.read().animations);
 const end=await f.resolve(3,false),colorAt=(propertyPath:"stroke.color"|"gradient.color")=>resolveAnimationPathValueAtTime({animations:f.read().animations,propertyPath,localTime:tick(3),fallbackValue:params[propertyPath]}),expected={stroke:colorAt("stroke.color"),gradient:colorAt("gradient.color")};console.log("colors endpoint:",JSON.stringify({actual:{stroke:end.paint!.stroke!.color,gradient:end.paint!.gradientColor},expected}));expect({stroke:end.paint!.stroke!.color,gradient:end.paint!.gradientColor}).toEqual(expected);
 const check=async()=>{for(const t of [0,.5,1.5,3,3.9])for(const preview of [true,false]){const p=await f.resolve(t,preview),want=await f.resolve(t,preview,baked(f.read(),t));expect(p.paint!.stroke).toEqual(want.paint!.stroke);expect(p.paint!.gradientColor).toEqual(want.paint!.gradientColor);expect(p.paint!.shadow).toEqual(base.paint!.shadow);expect(layout(p)).toEqual(layout(base));}};
 await check();
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{startTime:tick(6),params:{...f.read().params,"stroke.enabled":false,"gradient.enabled":false}}}]});for(const preview of [true,false]){const p=await f.resolve(3,preview);expect(p.paint!.stroke).toBeNull();expect(p.paint!.gradientColor).toBeNull();}expect(JSON.stringify(f.read().animations)).toBe(authored);f.editor.command.undo();await check();f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);expect((await f.resolve(3,false)).paint).toEqual(base.paint);f.editor.command.redo();expect(JSON.stringify(f.read().animations)).toBe(authored);await check();
});
