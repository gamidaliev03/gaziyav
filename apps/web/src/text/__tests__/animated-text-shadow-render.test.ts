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
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
const T=120000,tick=(s:number)=>Math.round(s*T) as MediaTime;
const canvas={width:1280,height:720},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const fields={"shadow.color":["#ff0000aa","#0000ffcc"],"shadow.blur":[4,40],"shadow.offsetX":[-10,30],"shadow.offsetY":[5,-25]} as const;
const params={content:"TEST",fontSize:8,fontFamily:"Arial",color:"#ffffff","shadow.enabled":true,"shadow.color":fields["shadow.color"][0],"shadow.blur":4,"shadow.offsetX":-10,"shadow.offsetY":5,"stroke.enabled":true,"stroke.color":"#333333","stroke.width":2};
function fixture() {
 const caption:TextElement={id:"caption",name:"Synthetic",type:"text",startTime:tick(2),duration:tick(4),trimStart:tick(0),trimEnd:tick(0),params};
 const tracks:SceneTracks={overlay:[{id:"text-track",name:"Text",type:"text",elements:[caption],hidden:false}],main:{id:"main",name:"Main",type:"video",muted:false,hidden:false,elements:[]},audio:[]};
 const scene:TScene={id:"root",name:"Root",isMain:true,nested:false,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)};
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:"root",settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[scene],activeSceneId:"root"});
 const ref={trackId:"text-track",elementId:"caption"};const read=()=>editor.scenes.getActiveScene().tracks.overlay[0].elements[0] as TextElement;
 const paint=async(t:number,preview:boolean)=>{
  const tree=buildScene({tracks:editor.scenes.getActiveScene().tracks,canvasSize:canvas,mediaAssets:[],duration:tick(14),background:{type:"color",color:"#000000"},isPreview:preview});
  const result=await resolveRenderTree({node:tree,renderer,time:tick(read().startTime/T+t),strict:!preview});expect(result.issues).toEqual([]);
  const node=tree.children.find(n=>n instanceof TextNode) as InstanceType<typeof TextNode>;expect(node.resolved).toBeDefined();return node.resolved!.paint!;
 };
 const animate=()=>editor.timeline.upsertKeyframes({keyframes:Object.entries(fields).flatMap(([propertyPath,[a,b]])=>[{...ref,propertyPath,time:tick(0),value:a},{...ref,propertyPath,time:tick(3),value:b}])});
 return {editor,caption,ref,read,paint,animate};
}
const expected=(element:TextElement,t:number)=>{
 const localTime=tick(t),a=element.animations;
 const color=resolveAnimationPathValueAtTime({animations:a,propertyPath:"shadow.color",localTime,fallbackValue:params["shadow.color"]});
 const at=(propertyPath:Exclude<keyof typeof fields,"shadow.color">)=>resolveAnimationPathValueAtTime({animations:a,propertyPath,localTime,fallbackValue:params[propertyPath]});
 return {color,blurPercent:at("shadow.blur"),offsetXPercent:at("shadow.offsetX"),offsetYPercent:at("shadow.offsetY")};
};
test("actual Inspector-keyframable text Shadow paint follows color, blur and both offsets at local playhead; Undo/Redo",async()=>{
 const f=fixture();
 for(const key of Object.keys(fields)) expect(getElementParam({element:f.caption,key})?.keyframable).not.toBe(false);
 const base=await f.paint(3,false),original=JSON.stringify(f.read()),depth=f.editor.command.depth();f.animate();expect(f.editor.command.depth()).toBe(depth+1);
 const authored=JSON.stringify(f.read().animations),check=async()=>{for(const t of [0,.5,1.5,3,3.9])for(const preview of [true,false]){const p=await f.paint(t,preview),want=expected(f.read(),t);console.log(`shadow ${t}s preview=${preview}:`,JSON.stringify(p.shadow),JSON.stringify(want));expect(p.shadow).toEqual(want);expect(p.stroke).toEqual(base.stroke);}};
 await check();
 // A placed text at a different global start must still use its own local clock.
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{startTime:tick(6)}}]});expect(JSON.stringify(f.read().animations)).toBe(authored);await check();
 f.editor.command.undo();expect(f.read().startTime).toBe(tick(2));await check();
 f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);expect(await f.paint(3,false)).toEqual(base);
 f.editor.command.redo();expect(JSON.stringify(f.read().animations)).toBe(authored);await check();
});

test("Text Shadow bypass never paints, and re-enable keeps authored keys; static legacy paint unchanged",async()=>{
 const f=fixture(),base=await f.paint(3,true);expect(base.shadow).toEqual({color:"#ff0000aa",blurPercent:4,offsetXPercent:-10,offsetYPercent:5});
 f.animate();const authored=JSON.stringify(f.read().animations);
 f.editor.timeline.updateElements({updates:[{...f.ref,patch:{params:{...f.read().params,"shadow.enabled":false}}}]});
 expect((await f.paint(3,true)).shadow).toBeNull();expect((await f.paint(3,false)).shadow).toBeNull();expect(JSON.stringify(f.read().animations)).toBe(authored);
 f.editor.command.undo();expect((await f.paint(3,false)).shadow).toEqual(expected(f.read(),3));expect(JSON.stringify(f.read().animations)).toBe(authored);
});
