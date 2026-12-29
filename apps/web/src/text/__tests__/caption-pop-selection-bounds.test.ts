import { afterAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { SceneTracks, TextElement, TScene } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
await installOpenCutWasm();
// Synthetic font measurement and a recording 2D context only. Both
// production TextNode drawing and the real preview selection resolver run.
type Matrix=[number,number,number,number,number,number];type Point={x:number,y:number};
class Recorder {
 font="64px Arial";letterSpacing="0px";lineWidth=1;globalAlpha=1;textAlign="left";textBaseline="middle";
 matrix:Matrix=[1,0,0,1,0,0];state:{matrix:Matrix;font:string;letterSpacing:string;lineWidth:number;globalAlpha:number}[]=[];drawn:{text:string,stroke:boolean,points:Point[]}[]=[];
 measureText(text:string){const size=Number(/([\d.]+)px/.exec(this.font)?.[1]??64),width=text.length*12*size/64+Math.max(0,text.length-1)*parseFloat(this.letterSpacing);return {width,actualBoundingBoxAscent:size*.55,actualBoundingBoxDescent:size*.20,actualBoundingBoxLeft:0,actualBoundingBoxRight:width,fontBoundingBoxAscent:size*.55,fontBoundingBoxDescent:size*.20};}
 save(){this.state.push({matrix:[...this.matrix],font:this.font,letterSpacing:this.letterSpacing,lineWidth:this.lineWidth,globalAlpha:this.globalAlpha});}
 restore(){const s=this.state.pop();if(s)Object.assign(this,s);}
 multiply([a,b,c,d,e,f]:Matrix){const [A,B,C,D,E,F]=this.matrix;this.matrix=[A*a+C*b,B*a+D*b,A*c+C*d,B*c+D*d,A*e+C*f+E,B*e+D*f+F];}
 translate(x:number,y:number){this.multiply([1,0,0,1,x,y]);}scale(x:number,y:number){this.multiply([x,0,0,y,0,0]);}rotate(r:number){const c=Math.cos(r),s=Math.sin(r);this.multiply([c,s,-s,c,0,0]);}
 map(x:number,y:number):Point{const [a,b,c,d,e,f]=this.matrix;return {x:a*x+c*y+e,y:b*x+d*y+f};}
 capture(text:string,x:number,y:number,stroke:boolean){const m=this.measureText(text),pad=stroke?this.lineWidth/2:0,edges=[x-m.actualBoundingBoxLeft-pad,x+m.actualBoundingBoxRight+pad],ys=[y-m.actualBoundingBoxAscent-pad,y+m.actualBoundingBoxDescent+pad];this.drawn.push({text,stroke,points:edges.flatMap(x=>ys.map(y=>this.map(x,y)))});}
 fillText(s:string,x:number,y:number){this.capture(s,x,y,false);}strokeText(s:string,x:number,y:number){this.capture(s,x,y,true);}
}
const originalCanvas=globalThis.OffscreenCanvas,originalDocument=globalThis.document;
class SyntheticCanvas {width=1;height=1;getContext(){return new Recorder();}}
if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:SyntheticCanvas});
afterAll(()=>{if(!originalCanvas) Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:originalCanvas});if(!originalDocument) Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:originalDocument});});
const { EditorCore }=await import("@/core");
const { storageService }=await import("@/services/storage/service");
const { buildScene }=await import("@/services/renderer/scene-builder");
const { resolveRenderTree }=await import("@/services/renderer/resolve");
const { TextNode,renderTextToContext }=await import("@/services/renderer/nodes/text-node");
const { getVisibleElementWithBounds }=await import("@/preview/element-bounds");
const { resolveAnimationPathValueAtTime }=await import("@/animation/resolve");
const { getElementParam }=await import("@/params/registry");
const { buildRuns }=await import("@/text/primitives");
const { wordPopScale }=await import("@/animation/presets");
const { isCaptionElement }=await import("@/subtitles/apply-style");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
const T=120000,tick=(s:number)=>Math.round(s*T) as MediaTime;
const canvas={width:1280,height:720},renderer={...canvas,fps:{numerator:30,denominator:1}} as CanvasRenderer;
const params={content:"TEST TEST TEST TEST",fontSize:8,fontFamily:"Arial",color:"#ffffff","caption.style":"cc-pop-up","caption.words":"0 1 2 3","highlight.mode":"pop","highlight.color":"#00ff00","highlight.scale":1,"highlight.index":-1,"box.width":0,"box.maxLines":0,"box.autoFit":false,"stroke.enabled":false,"transform.positionX":0,"transform.positionY":0,"transform.scaleX":1,"transform.scaleY":1,"transform.rotate":0};
function fixture(patch:TextElement["params"]={}) {
 const caption:TextElement={id:"caption",name:"Synthetic",type:"text",startTime:tick(2),duration:tick(4),trimStart:tick(0),trimEnd:tick(0),params:{...params,...patch}};
 const tracks:SceneTracks={overlay:[{id:"text-track",name:"Text",type:"text",elements:[caption],hidden:false}],main:{id:"main",name:"Main",type:"video",muted:false,hidden:false,elements:[]},audio:[]};
 const scene:TScene={id:"root",name:"Root",isMain:true,nested:false,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)};
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:"root",settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[scene],activeSceneId:"root"});
 const ref={trackId:"text-track",elementId:"caption"};const read=()=>editor.scenes.getActiveScene().tracks.overlay[0].elements[0] as TextElement;
 const draw=async(t:number,preview:boolean)=>{
  const tree=buildScene({tracks:editor.scenes.getActiveScene().tracks,canvasSize:canvas,mediaAssets:[],duration:tick(14),background:{type:"color",color:"#000000"},isPreview:preview});
  const result=await resolveRenderTree({node:tree,renderer,time:tick(read().startTime/T+t),strict:!preview});expect(result.issues).toEqual([]);
  const node=tree.children.find(n=>n instanceof TextNode) as InstanceType<typeof TextNode>;expect(node.resolved?.paint).toBeDefined();const ctx=new Recorder();renderTextToContext({node,ctx:ctx as unknown as CanvasRenderingContext2D});return {drawn:ctx.drawn,measured:node.resolved!.measuredText.visualRect,highlight:node.resolved!.paint!.highlight};
 };
 const selection=(t:number)=>{const old=globalThis.document;if(!old)Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:{createElement:()=>new SyntheticCanvas()}});try{const hit=getVisibleElementWithBounds({tracks:editor.scenes.getActiveScene().tracks,selection:ref,currentTime:tick(read().startTime/T+t),canvasSize:canvas,mediaAssets:[]});expect(hit).not.toBeNull();return hit!.bounds;}finally{if(!old)Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:old});}};
 const animate=()=>editor.timeline.upsertKeyframes({keyframes:[{...ref,propertyPath:"highlight.scale",time:tick(0),value:1},{...ref,propertyPath:"highlight.scale",time:tick(3),value:2.5}]});
 const set=(patch:TextElement["params"])=>editor.timeline.updateElements({updates:[{...ref,patch:{params:{...read().params,...patch}}}]});return {editor,read,draw,selection,animate,set};
}
function overflow(bounds:ReturnType<ReturnType<typeof fixture>["selection"]>,runs:Awaited<ReturnType<ReturnType<typeof fixture>["draw"]>>["drawn"]){
 const rad=-bounds.rotation*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad),w=Math.abs(bounds.width)/2,h=Math.abs(bounds.height)/2;let max=0;for(const run of runs)for(const p of run.points){const x=p.x-bounds.cx,y=p.y-bounds.cy;max=Math.max(max,Math.abs(x*c-y*s)-w,Math.abs(x*s+y*c)-h);}return max;
}
const geometry=(x:ReturnType<ReturnType<typeof fixture>["selection"]>)=>[x.cx,x.cy,x.width,x.height,x.rotation];

test("Pop selection contains actual enlarged active word and all displaced neighbors; renderer layout remains untouched",async()=>{
 const f=fixture(),before=await f.draw(3.5,false),base=f.selection(3.5),original=JSON.stringify(f.read());f.animate();const authored=JSON.stringify(f.read().animations),draw=await f.draw(3.5,false),bounds=f.selection(3.5),excess=overflow(bounds,draw.drawn);console.log("Pop selection active2.5:",JSON.stringify({base,bounds,overflow:excess,drawn:draw.drawn.map(r=>({text:r.text,points:r.points}))}));expect(draw.highlight?.scale).toBe(2.5);expect(draw.drawn.length).toBe(4);expect(excess).toBeLessThanOrEqual(1e-8);expect(Math.abs(bounds.width)).toBeGreaterThan(Math.abs(base.width));expect(Math.abs(bounds.height)).toBeGreaterThan(Math.abs(base.height));expect(draw.measured).toEqual(before.measured);
 for(const t of [.1,.5,1.1,2.5,3.5]){const p=await f.draw(t,true),q=await f.draw(t,false);expect(p).toEqual(q);expect(overflow(f.selection(t),p.drawn)).toBeLessThanOrEqual(1e-8);}
 f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(original);expect(geometry(f.selection(3.5))).toEqual(geometry(base));expect(await f.draw(3.5,false)).toEqual(before);f.editor.command.redo();expect(JSON.stringify(f.read().animations)).toBe(authored);expect(geometry(f.selection(3.5))).toEqual(geometry(bounds));expect(await f.draw(3.5,false)).toEqual(draw);
});

for(const variant of [{name:"mirrored",sx:-1.25,sy:.8,rotate:0},{name:"rotated",sx:1.25,sy:1.25,rotate:28}])test(`Pop selection covers wrapped/aligned displaced words and their strokes: ${variant.name}; unrelated text remains stable`,async()=>{
 const f=fixture({"box.width":11,textAlign:"right","stroke.enabled":true,"stroke.width":5,"stroke.color":"#ff0000","transform.positionX":50,"transform.positionY":30,"transform.scaleX":variant.sx,"transform.scaleY":variant.sy,"transform.rotate":variant.rotate});f.set({"highlight.scale":2.5});const p=await f.draw(3.5,true),q=await f.draw(3.5,false),bound=f.selection(3.5),excess=overflow(bound,p.drawn);console.log(`Wrapped ${variant.name} Pop selection overflow:`,excess);expect(p).toEqual(q);expect(p.drawn.some(r=>r.stroke)).toBe(true);expect(excess).toBeLessThanOrEqual(1e-8);
 f.set({"highlight.mode":"none","stroke.enabled":false});const none=await f.draw(3.5,false),plain=f.selection(3.5);expect(none.highlight).toBeNull();expect(Math.abs(plain.width)).toBeCloseTo(none.measured.width*Math.abs(variant.sx),6);expect(Math.abs(plain.height)).toBeCloseTo(none.measured.height*Math.abs(variant.sy),6);f.editor.command.undo();expect(geometry(f.selection(3.5))).toEqual(geometry(bound));expect(await f.draw(3.5,false)).toEqual(q);
});
