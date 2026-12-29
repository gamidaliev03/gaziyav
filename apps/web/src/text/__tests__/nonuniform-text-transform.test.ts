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
 matrix:Matrix=[1,0,0,1,0,0];state:{matrix:Matrix;font:string;letterSpacing:string;lineWidth:number;globalAlpha:number}[]=[];drawn:{text:string,stroke:boolean,points:Point[],matrix:Matrix}[]=[];
 measureText(text:string){const size=Number(/([\d.]+)px/.exec(this.font)?.[1]??64),width=text.length*12*size/64+Math.max(0,text.length-1)*parseFloat(this.letterSpacing);return {width,actualBoundingBoxAscent:size*.55,actualBoundingBoxDescent:size*.20,actualBoundingBoxLeft:0,actualBoundingBoxRight:width,fontBoundingBoxAscent:size*.55,fontBoundingBoxDescent:size*.20};}
 save(){this.state.push({matrix:[...this.matrix],font:this.font,letterSpacing:this.letterSpacing,lineWidth:this.lineWidth,globalAlpha:this.globalAlpha});}
 restore(){const s=this.state.pop();if(s)Object.assign(this,s);}
 multiply([a,b,c,d,e,f]:Matrix){const [A,B,C,D,E,F]=this.matrix;this.matrix=[A*a+C*b,B*a+D*b,A*c+C*d,B*c+D*d,A*e+C*f+E,B*e+D*f+F];}
 translate(x:number,y:number){this.multiply([1,0,0,1,x,y]);}scale(x:number,y:number){this.multiply([x,0,0,y,0,0]);}rotate(r:number){const c=Math.cos(r),s=Math.sin(r);this.multiply([c,s,-s,c,0,0]);}
 map(x:number,y:number):Point{const [a,b,c,d,e,f]=this.matrix;return {x:a*x+c*y+e,y:b*x+d*y+f};}
 capture(text:string,x:number,y:number,stroke:boolean){const m=this.measureText(text),pad=stroke?this.lineWidth/2:0,edges=[x-m.actualBoundingBoxLeft-pad,x+m.actualBoundingBoxRight+pad],ys=[y-m.actualBoundingBoxAscent-pad,y+m.actualBoundingBoxDescent+pad];this.drawn.push({text,stroke,points:edges.flatMap(x=>ys.map(y=>this.map(x,y))),matrix:[...this.matrix]});}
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
const { getVisibleElementWithBounds,getVisibleElementsWithBounds,getCornerPosition,getEdgeHandlePosition,getBoundsPoint,getBoundsAabb }=await import("@/preview/element-bounds");
const { hitTest }=await import("@/preview/hit-test");
const { TransformHandleController }=await import("@/preview/controllers/transform-handle-controller");
const { PreviewInteractionController }=await import("@/preview/controllers/preview-interaction-controller");
const { affineEdgeAxis,affineAuthoredDelta,affineSnapGeometry,keepAffineCenter }=await import("@/preview/affine-text-gestures");
const { followPlace }=await import("@/motion/follow");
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
 const set=(patch:TextElement["params"])=>editor.timeline.updateElements({updates:[{...ref,patch:{params:{...read().params,...patch}}}]});return {editor,ref,read,draw,selection,animate,set};
}
const names=["top-left","top-right","bottom-left","bottom-right"] as const;
const map=([a,b,c,d,e,f]:Matrix,x:number,y:number)=>({x:a*x+c*y+e,y:b*x+d*y+f});
const unmap=([a,b,c,d,e,f]:Matrix,p:Point)=>{const x=p.x-e,y=p.y-f,det=a*d-b*c;return{x:(d*x-c*y)/det,y:(a*y-b*x)/det};};
const within=(r:{left:number;top:number;width:number;height:number},p:Point)=>p.x>=r.left-1e-5&&p.x<=r.left+r.width+1e-5&&p.y>=r.top-1e-5&&p.y<=r.top+r.height+1e-5;
for(const v of [{name:"control uniform",sx:1.25,sy:1.25,r:35},{name:"control nonuniform no rotation",sx:2,sy:.5,r:0},{name:"nonuniform positive and rotated",sx:2,sy:.5,r:35},{name:"mirrored and rotated",sx:-1.25,sy:1.25,r:35},{name:"mirrored nonuniform and rotated",sx:-1.25,sy:.8,r:28}])test(`actual plain Text drawing, selection handles and hit area coincide: ${v.name}`,async()=>{
 const f=fixture({content:"TEST TEST",textAlign:"right","highlight.mode":"none","box.width":0,"stroke.enabled":false,"transform.positionX":50,"transform.positionY":30,"transform.scaleX":v.sx,"transform.scaleY":v.sy,"transform.rotate":v.r});const draw=await f.draw(2,false),preview=await f.draw(2,true);expect(draw).toEqual(preview);expect(draw.highlight).toBeNull();const bounds=f.selection(2),m=draw.drawn[0].matrix,r=draw.measured;
 const coords=[[r.left,r.top],[r.left+r.width,r.top],[r.left,r.top+r.height],[r.left+r.width,r.top+r.height]],expected=coords.map(([x,y])=>map(m,x,y)),actual=names.map(corner=>getCornerPosition({bounds,corner}));const delta=actual.map((p,i)=>Math.hypot(p.x-expected[i].x,p.y-expected[i].y));
 const point=(x:number,y:number)=>map(m,r.left+r.width*x,r.top+r.height*y),hit=(p:Point)=>!!hitTest({canvasX:p.x,canvasY:p.y,elementsWithBounds:[{trackId:"text-track",elementId:"caption",element:f.read(),bounds}]});const falseNeg=[];for(const x of [.02,.1,.5,.9,.98])for(const y of [.02,.1,.5,.9,.98]){const p=point(x,y);if(!hit(p))falseNeg.push(p);}
 const falsePos=[];for(const x of [.02,.1,.5,.9,.98])for(const y of [.02,.1,.5,.9,.98]){const p={x:actual[0].x+(actual[1].x-actual[0].x)*x+(actual[2].x-actual[0].x)*y,y:actual[0].y+(actual[1].y-actual[0].y)*x+(actual[2].y-actual[0].y)*y};if(hit(p)&&!within(r,unmap(m,p)))falsePos.push(p);}
 console.log(v.name,JSON.stringify({matrix:m,rect:r,bounds,cornerError:Math.max(...delta),falseNegativeCount:falseNeg.length,falsePositiveCount:falsePos.length,missExample:falseNeg[0],unpaintedHitExample:falsePos[0]}));
 expect(Math.max(...delta)).toBeLessThan(1e-8);expect(falseNeg.length).toBe(0);expect(falsePos.length).toBe(0);
});

function nearPoint(a:Point,b:Point){expect(a.x).toBeCloseTo(b.x,6);expect(a.y).toBeCloseTo(b.y,6);}
function controller(f:ReturnType<typeof fixture>,shift=true){const editor=f.editor;let held=false;const target={setPointerCapture(){held=true;},hasPointerCapture(){return held;},releasePointerCapture(){held=false;}};const event=(p:Point)=>({pointerId:1,currentTarget:target,clientX:p.x,clientY:p.y,stopPropagation(){}} as never);const instance=new TransformHandleController({depsRef:{current:{viewport:{screenToCanvas:({clientX,clientY})=>({x:clientX,y:clientY}),screenPixelsToLogicalThreshold:()=>({x:8,y:8})},input:{isShiftHeld:()=>shift},scene:{getSelectedElements:()=>[f.ref],getTracks:()=>editor.timeline.getPreviewTracks()??editor.scenes.getActiveScene().tracks,getCurrentTime:()=>tick(4),getMediaAssets:()=>[],getCanvasSize:()=>canvas},timeline:{previewElements:updates=>editor.timeline.previewElements({updates}),commitPreview:()=>editor.timeline.commitPreview(),discardPreview:()=>editor.timeline.discardPreview()},preview:{}}}});return {instance,event,held:()=>held,bounds:()=>instance.selectedWithBounds!.bounds};}
function withDocument<T>(fn:()=>T):T{const old=globalThis.document;if(!old)Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:{createElement:()=>new SyntheticCanvas()}});try{return fn();}finally{if(!old)Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:old});}}
for(const v of [{sx:2,sy:.5,r:35},{sx:-1.25,sy:.8,r:28},{sx:-1.25,sy:1.25,r:90},{sx:1.25,sy:1.25,r:45}])test(`actual handle controller no jump, correct signed edge/corner/rotation and Undo: ${JSON.stringify(v)}`,()=>withDocument(()=>{
 const f=fixture({content:"TEST TEST",textAlign:"right","highlight.mode":"none","box.width":0,"transform.positionX":50,"transform.positionY":30,"transform.scaleX":v.sx,"transform.scaleY":v.sy,"transform.rotate":v.r});const c=controller(f),base=c.bounds(),center={x:base.cx,y:base.cy},old=JSON.stringify(f.read()),depth=f.editor.command.depth();
 const edge="right" as const,start=getEdgeHandlePosition({bounds:base,edge}),axis=affineEdgeAxis(base,edge,v.sx,v.sy)!;expect(axis).toBeDefined();if(v.r===90)expect(axis.axis).toBe("y");c.instance.onEdgePointerDown({event:c.event(start),edge});c.instance.onPointerMove({event:c.event(start)});nearPoint({x:c.bounds().cx,y:c.bounds().cy},center);const after={...start,[axis.axis]:start[axis.axis]+25};c.instance.onPointerMove({event:c.event(after)});const edited=c.bounds();nearPoint({x:edited.cx,y:edited.cy},center);nearPoint(getEdgeHandlePosition({bounds:edited,edge}),after);c.instance.onPointerUp();expect(c.held()).toBe(false);expect(f.editor.command.depth()).toBe(depth+1);f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(old);
 const corner="bottom-right" as const,cornerStart=getCornerPosition({bounds:base,corner}),cornerAfter={x:center.x+(cornerStart.x-center.x)*1.3,y:center.y+(cornerStart.y-center.y)*1.3};c.instance.onCornerPointerDown({event:c.event(cornerStart),corner});c.instance.onPointerMove({event:c.event(cornerStart)});nearPoint(getCornerPosition({bounds:c.bounds(),corner}),cornerStart);c.instance.onPointerMove({event:c.event(cornerAfter)});nearPoint(getCornerPosition({bounds:c.bounds(),corner}),cornerAfter);c.instance.onPointerUp();expect(f.read().params['transform.scaleX']).toBeCloseTo(v.sx*1.3,6);expect(f.read().params['transform.scaleY']).toBeCloseTo(v.sy*1.3,6);f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(old);
 const top=getBoundsPoint(base,0,-1),vx=(top.x-center.x)/v.sx,vy=(top.y-center.y)/v.sy,rad=20*Math.PI/180,turned={x:center.x+v.sx*(vx*Math.cos(rad)-vy*Math.sin(rad)),y:center.y+v.sy*(vx*Math.sin(rad)+vy*Math.cos(rad))};c.instance.onRotationPointerDown({event:c.event(top)});c.instance.onPointerMove({event:c.event(top)});nearPoint(getBoundsPoint(c.bounds(),0,-1),top);c.instance.onPointerMove({event:c.event(turned)});nearPoint(getBoundsPoint(c.bounds(),0,-1),turned);c.instance.onPointerUp();expect(f.read().params['transform.rotate']).toBeCloseTo(v.r+20,6);f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(old);
 c.instance.onEdgePointerDown({event:c.event(start),edge});c.instance.onPointerMove({event:c.event(after)});c.instance.cancel();expect(f.editor.timeline.isPreviewActive()).toBe(false);expect(JSON.stringify(f.read())).toBe(old);expect(c.held()).toBe(false);c.instance.destroy();
}));

test("affine signed resize snaps the actual left edge rather than changing mirror sign",()=>withDocument(()=>{
 const v={sx:-1.25,sy:.8,r:28},f=fixture({content:"TEST TEST",textAlign:"right","highlight.mode":"none","box.width":0,"transform.positionX":50,"transform.positionY":30,"transform.scaleX":v.sx,"transform.scaleY":v.sy,"transform.rotate":v.r}),c=controller(f,false),base=c.bounds();const transform={position:{x:50,y:30},scaleX:v.sx,scaleY:v.sy,rotate:v.r};const snap=affineSnapGeometry(base,transform,canvas),edge="right" as const,axis=affineEdgeAxis(base,edge,v.sx,v.sy)!;expect(axis.axis).toBe("x");const start=getEdgeHandlePosition({bounds:base,edge}),want=-2*snap.center.x/snap.baseWidth,proposed=want+.01;const pointer={x:start.x+(proposed-v.sx)*axis.lever,y:start.y};c.instance.onEdgePointerDown({event:c.event(start),edge});c.instance.onPointerMove({event:c.event(pointer)});const actual=c.bounds();expect(getBoundsAabb(actual).left).toBeCloseTo(canvas.width/2,6);expect(actual.width).toBeLessThan(0);c.instance.onPointerUp();expect(f.read().params['transform.scaleX']).toBeCloseTo(want,6);c.instance.destroy();
}));

test("followed affine resize/rotation compensation uses tracker inverse position transform, including move-off",()=>withDocument(()=>{
 const f=fixture({content:"TEST TEST",textAlign:"right","highlight.mode":"none","box.width":0,"transform.positionX":50,"transform.positionY":30,"transform.scaleX":-1.25,"transform.scaleY":.8,"transform.rotate":28}),base=f.selection(2),a=base.textAffine!,initial={position:{x:50,y:30},scaleX:-1.25,scaleY:.8,rotate:28};
 for(const move of [true,false]){const off={x:20,y:40,scale:1.5,rotate:35,cx:20,cy:40,ax:0,ay:0,move};const place=(t:typeof initial)=>followPlace({x:t.position.x,y:t.position.y,scaleX:t.scaleX,scaleY:t.scaleY,rotate:t.rotate},off);const rect=a.rect,centerOf=(t:typeof initial)=>{const p=place(t),r=p.rotate*Math.PI/180,x=rect.left+rect.width/2,y=rect.top+rect.height/2;return{x:canvas.width/2+p.x+p.scaleX*(x*Math.cos(r)-y*Math.sin(r)),y:canvas.height/2+p.y+p.scaleY*(x*Math.sin(r)+y*Math.cos(r))};};const q=place(initial),center=centerOf(initial);const followed={...base,cx:center.x,cy:center.y,rotation:q.rotate,textAffine:{...a,anchor:{x:canvas.width/2+q.x,y:canvas.height/2+q.y},scaleX:q.scaleX,scaleY:q.scaleY,follow:off}};const next={...initial,scaleX:-2,scaleY:1.2,rotate:75};nearPoint(centerOf(keepAffineCenter(followed,initial,next)),center);const delta=affineAuthoredDelta(followed,{x:15,y:-9}),moved=centerOf({...initial,position:{x:initial.position.x+delta.x,y:initial.position.y+delta.y}});nearPoint(moved,{x:center.x+15,y:center.y-9});}
}));

test("actual preview drag snaps mirrored rotated text's true AABB and undone translation",()=>withDocument(()=>{
 const f=fixture({content:"TEST TEST",textAlign:"right","highlight.mode":"none","box.width":0,"transform.positionX":50,"transform.positionY":30,"transform.scaleX":-1.25,"transform.scaleY":.8,"transform.rotate":28}),editor=f.editor,base=f.selection(2),aabb=getBoundsAabb(base),start={x:base.cx,y:base.cy};let captured=false;let selection=[f.ref];const target={setPointerCapture(){captured=true;},hasPointerCapture(){return captured;},releasePointerCapture(){captured=false;}};const event=(p:Point)=>({clientX:p.x,clientY:p.y,pointerId:1,button:0,currentTarget:target,altKey:false,metaKey:false,shiftKey:false} as never);
 const c=new PreviewInteractionController({depsRef:{current:{viewport:{screenToCanvas:({clientX,clientY})=>({x:clientX,y:clientY}),screenPixelsToLogicalThreshold:()=>({x:8,y:8})},scene:{getTracks:()=>editor.timeline.getPreviewTracks()??editor.scenes.getActiveScene().tracks,getCurrentTime:()=>tick(4),getMediaAssets:()=>[],getCanvasSize:()=>canvas},selection:{getSelected:()=>selection,setSelected:refs=>{selection=[...refs];},clearSelection:()=>{selection=[];},groupOf:ref=>[ref]},timeline:{getElementsWithTracks:args=>editor.timeline.getElementsWithTracks({elements:[...args.elements]}),previewElements:updates=>editor.timeline.previewElements({updates}),commitPreview:()=>editor.timeline.commitPreview(),discardPreview:()=>editor.timeline.discardPreview(),beginDuplicate:()=>null,commitDuplicate:()=>{},discardDuplicate:()=>{}},playback:{getIsPlaying:()=>false,subscribe:()=>()=>{}},preview:{isMaskMode:()=>false}}}});const old=JSON.stringify(f.read());const dx=canvas.width/2-aabb.left+2,p={x:start.x+dx,y:start.y};c.onPointerDown(event(start));c.onPointerMove(event(p));c.onPointerUp(event(p));const moved=f.selection(2);expect(getBoundsAabb(moved).left).toBeCloseTo(canvas.width/2,6);expect(captured).toBe(false);editor.command.undo();expect(JSON.stringify(f.read())).toBe(old);c.destroy();
}));


// A uniformly scaled (ordinary rectangular) text layer can become carried,
// turned and scaled by a real tracker at render time. Its measured rectangle
// must be transformed with the same authored anchor, not the canvas origin.
function followedUniformFixture(v:{scale:number;turn:number;move?:boolean;linked?:boolean;sx?:number;sy?:number;rotation?:number}){
 const f=fixture({content:"TEST TEST",textAlign:"right","highlight.mode":"none","box.width":0,"stroke.enabled":false,"transform.positionX":-140,"transform.positionY":95,"transform.scaleX":v.sx??1.25,"transform.scaleY":v.sy??1.25,"transform.rotate":v.rotation??0});
 const tracks=f.editor.scenes.getActiveScene().tracks,tracker={id:"trk",name:"Synthetic source tracker",kind:"object" as const,samples:[[0,.53,.47,.1*v.scale,.1*v.scale,v.turn,1],[9,.53,.47,.1*v.scale,.1*v.scale,v.turn,1]],frame:[1280,720] as [number,number],smoothing:0};
 const video={id:"carrier",type:"video" as const,name:"Synthetic tracker metadata",mediaId:"metadata-only",startTime:tick(0),duration:tick(9),trimStart:tick(0),trimEnd:tick(0),params:{},trackers:[tracker]};
 const link={clipId:"carrier",trackerId:"trk",anchor:[0,0] as [number,number],size0:.1,angle0:0,...(v.move===false?{move:false}:{})};
 if(v.linked!==false) f.editor.timeline.updateTracks({...tracks,main:{...tracks.main,hidden:true,elements:[video]},overlay:[{...tracks.overlay[0],elements:[{...f.read(),follow:link}]}]} as SceneTracks);
 return f;
}
function geometryAgainstRender(f:ReturnType<typeof fixture>,draw:Awaited<ReturnType<ReturnType<typeof fixture>["draw"]>>,at:number){
 const bounds=f.selection(at),m=draw.drawn[0].matrix,r=draw.measured;
 const expected=[[r.left,r.top],[r.left+r.width,r.top],[r.left,r.top+r.height],[r.left+r.width,r.top+r.height]].map(([x,y])=>map(m,x,y)),actual=names.map(corner=>getCornerPosition({bounds,corner}));
 const error=Math.max(...actual.map((a,i)=>Math.hypot(a.x-expected[i].x,a.y-expected[i].y)));
 const hit=(p:Point)=>!!hitTest({canvasX:p.x,canvasY:p.y,elementsWithBounds:[{trackId:"text-track",elementId:"caption",element:f.read(),bounds}]});
 let miss=0,falseHit=0;
 for(const x of [.02,.1,.5,.9,.98])for(const y of [.02,.1,.5,.9,.98]){
  if(!hit(map(m,r.left+r.width*x,r.top+r.height*y)))miss++;
  const p={x:actual[0].x+(actual[1].x-actual[0].x)*x+(actual[2].x-actual[0].x)*y,y:actual[0].y+(actual[1].y-actual[0].y)*x+(actual[2].y-actual[0].y)*y};if(hit(p)&&!within(r,unmap(m,p)))falseHit++;
 }
 const all=withDocument(()=>getVisibleElementsWithBounds({tracks:f.editor.scenes.getActiveScene().tracks,currentTime:tick(f.read().startTime/T+at),canvasSize:canvas,mediaAssets:[]}).find(e=>e.elementId===f.ref.elementId)!.bounds);
 expect(all).toEqual(bounds);
 return {bounds,error,miss,falseHit};
}
for(const v of [
 {name:"ordinary no follow",scale:1,turn:0,linked:false},
 {name:"move only",scale:1,turn:0},
 {name:"scale only",scale:1.3,turn:0},
 {name:"turn only",scale:1,turn:30},
 {name:"scale and turn",scale:1.3,turn:30},
 {name:"scale and turn without following position",scale:1.3,turn:30,move:false},
 {name:"already affine control",scale:1.3,turn:30,sx:-1.25,sy:.8,rotation:28},
])test(`actual followed ordinary text selection/draw parity: ${v.name}`,async()=>{
 const f=followedUniformFixture(v),strict=await f.draw(2,false),preview=await f.draw(2,true);expect(strict).toEqual(preview);
 const a=geometryAgainstRender(f,strict,2);console.log("UNIFORM FOLLOW",JSON.stringify({scenario:v.name,error:a.error,miss:a.miss,falseHit:a.falseHit}));
 expect(a.error).toBeLessThan(1e-8);expect(a.miss).toBe(0);expect(a.falseHit).toBe(0);
 if(v.linked===false)expect(a.bounds.textAffine).toBeUndefined();
});

for(const move of [true,false])test(`actual followed ordinary text corner/rotation preserves visible center and Undo, move=${move}`,async()=>{
 const f=followedUniformFixture({scale:1.3,turn:30,move}),initial=await f.draw(2,false),base=geometryAgainstRender(f,initial,2);
 const center={x:(initial.drawn[0].matrix[0]*(initial.measured.left+initial.measured.width/2)+initial.drawn[0].matrix[2]*(initial.measured.top+initial.measured.height/2)+initial.drawn[0].matrix[4]),y:(initial.drawn[0].matrix[1]*(initial.measured.left+initial.measured.width/2)+initial.drawn[0].matrix[3]*(initial.measured.top+initial.measured.height/2)+initial.drawn[0].matrix[5])};
 const old=JSON.stringify(f.read());const c=withDocument(()=>controller(f,true));
 const corner="bottom-right" as const,start=getCornerPosition({bounds:base.bounds,corner}),end={x:base.bounds.cx+(start.x-base.bounds.cx)*1.25,y:base.bounds.cy+(start.y-base.bounds.cy)*1.25};
 withDocument(()=>{c.instance.onCornerPointerDown({event:c.event(start),corner});c.instance.onPointerMove({event:c.event(end)});c.instance.onPointerUp()});
 const resized=await f.draw(2,false),rg=geometryAgainstRender(f,resized,2);const actualCenter=map(resized.drawn[0].matrix,resized.measured.left+resized.measured.width/2,resized.measured.top+resized.measured.height/2);console.log("UNIFORM FOLLOW RESIZE",JSON.stringify({move,centerDrift:Math.hypot(actualCenter.x-center.x,actualCenter.y-center.y),cornerError:rg.error}));
 nearPoint(actualCenter,center);expect(rg.error).toBeLessThan(1e-8);expect(f.read().params["transform.scaleX"]).toBeCloseTo(1.25*1.25,6);f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(old);
 const bounds=f.selection(2),top=getBoundsPoint(bounds,0,-1),anchor={x:bounds.cx,y:bounds.cy},rad=20*Math.PI/180,dx=top.x-anchor.x,dy=top.y-anchor.y,turned={x:anchor.x+dx*Math.cos(rad)-dy*Math.sin(rad),y:anchor.y+dx*Math.sin(rad)+dy*Math.cos(rad)};
 withDocument(()=>{c.instance.onRotationPointerDown({event:c.event(top)});c.instance.onPointerMove({event:c.event(turned)});c.instance.onPointerUp()});
 const rot=await f.draw(2,false),rotg=geometryAgainstRender(f,rot,2);nearPoint(map(rot.drawn[0].matrix,rot.measured.left+rot.measured.width/2,rot.measured.top+rot.measured.height/2),center);expect(rotg.error).toBeLessThan(1e-8);expect(f.read().params["transform.rotate"]).toBeCloseTo(20,6);f.editor.command.undo();expect(JSON.stringify(f.read())).toBe(old);c.instance.destroy();
});
