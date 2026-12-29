import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaTime } from "@/wasm";
import type { ElementRef, SceneTracks, TextElement, TScene } from "@/timeline/types";
await installOpenCutWasm();
const syntheticFont = { font:"64px Arial", letterSpacing:"0px", save(){}, restore(){}, measureText(text:string) { const size=Number(/([\d.]+)px/.exec(this.font)?.[1]??64), width=text.length*12*size/64; return {width, actualBoundingBoxAscent:size*.55, actualBoundingBoxDescent:size*.20, actualBoundingBoxLeft:0,actualBoundingBoxRight:width,fontBoundingBoxAscent:size*.55,fontBoundingBoxDescent:size*.20}; } };
const { EditorCore }=await import("@/core");
const { storageService }=await import("@/services/storage/service");
const { getVisibleElementWithBounds }=await import("@/preview/element-bounds");
const { PreviewInteractionController }=await import("@/preview/controllers/preview-interaction-controller");
const { makeFollowResolver }=await import("@/motion/follow");
(storageService as unknown as Record<string,unknown>).saveProject=async()=>{};
function withDocument<T>(fn:()=>T):T {
 const originalDocument=globalThis.document;
 if(!originalDocument) Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:{createElement:()=>({getContext:()=>({...syntheticFont})})}});
 try{return fn();}finally{if(!originalDocument)Object.defineProperty(globalThis,"document",{configurable:true,writable:true,value:originalDocument});}
}
const tick=(s:number)=>Math.round(s*120000) as MediaTime,canvas={width:1280,height:720};
type Point={x:number,y:number};
const near=(a:Point,b:Point)=>{expect(a.x).toBeCloseTo(b.x,6);expect(a.y).toBeCloseTo(b.y,6);};

const cases=[
 {name:"single follower",selected:"single"},
 {name:"mixed group, follower primary",selected:"mixed"},
 {name:"mixed group, ordinary primary",selected:"mixed",plainPrimary:true},
 {name:"mixed group with selected active carrier",selected:"carrier"},
 {name:"selected active carrier, follower move off",selected:"carrier",moveOff:true},
 {name:"selected active carrier with animated X",selected:"carrier",carrierAnimated:true},
 {name:"split carrier, active sibling selected",selected:"carrier",split:true},
 {name:"split carrier, inactive sibling selected",selected:"inactive",split:true},
] as const;
for(const raw of cases) test(`live preview grouped tracker translation: ${raw.name}`,()=>withDocument(()=>{
 const v=raw as {name:string;selected:string;plainPrimary?:boolean;moveOff?:boolean;carrierAnimated?:boolean;split?:boolean};
 const params={content:"TEST TEST",fontSize:8,fontFamily:"Arial",color:"#ffffff",textAlign:"right","highlight.mode":"none","box.width":0,"box.maxLines":0,"box.autoFit":false,"stroke.enabled":false,"transform.positionX":-350,"transform.positionY":170,"transform.scaleX":-1.25,"transform.scaleY":.8,"transform.rotate":28};
 const tracker={id:"trk",name:"Synthetic",kind:"object" as const,samples:[[0,.53,.49,.13,.13,30,1],[9,.53,.49,.13,.13,30,1]],frame:[1280,720] as [number,number],smoothing:0};
 const link={clipId:v.split?"old-carrier":"carrier",trackerId:"trk",anchor:[0,0] as [number,number],size0:.1,angle0:0,...(v.moveOff?{move:false}:{})};
 const follower:TextElement={id:"follower",name:"Follower",type:"text",startTime:tick(2),duration:tick(4),trimStart:tick(0),trimEnd:tick(0),params,follow:link,groupId:"g"};
 const other:TextElement={...follower,id:"other",name:"Other",follow:undefined,params:{...params,content:"OTHER","transform.positionX":400,"transform.positionY":0,"transform.scaleX":1,"transform.scaleY":1,"transform.rotate":0}};
 const carrier={id:"carrier",type:"video" as const,name:"Tracker source",mediaId:"vid",startTime:tick(v.split?2:0),duration:tick(9),trimStart:tick(0),trimEnd:tick(0),params:{},trackers:[tracker],groupId:"g"};
 const oldCarrier={...carrier,id:"old-carrier",startTime:tick(0),duration:tick(2)};
 const tracks={main:{id:"main",name:"Main",type:"video",muted:false,hidden:false,elements:[...(v.split?[oldCarrier]:[]),carrier]},overlay:[{id:"follower-track",name:"Follower",type:"text",elements:[follower],hidden:false},{id:"other-track",name:"Other",type:"text",elements:[other],hidden:false}],audio:[]} as SceneTracks;
 const scene:TScene={id:"root",name:"Root",isMain:true,nested:false,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)};
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[scene],currentSceneId:"root",settings:{fps:{numerator:30,denominator:1},canvasSize:canvas,background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[scene],activeSceneId:"root"});
 const f={trackId:"follower-track",elementId:"follower"},o={trackId:"other-track",elementId:"other"},carrierRef={trackId:"main",elementId:"carrier"},inactiveRef={trackId:"main",elementId:"old-carrier"},currentTime=tick(4);
 editor.timeline.upsertKeyframes({keyframes:[{...f,propertyPath:"fontSize",time:tick(0),value:6},{...f,propertyPath:"fontSize",time:tick(3),value:10}]});
 if(v.carrierAnimated)editor.timeline.upsertKeyframes({keyframes:[{...carrierRef,propertyPath:"transform.positionX",time:tick(0),value:20},{...carrierRef,propertyPath:"transform.positionX",time:tick(8),value:20}]});
 const selected=v.selected==="single"?[f]:[f,o,...(v.selected==="carrier"?[carrierRef]:v.selected==="inactive"?[inactiveRef]:[])];let captured=false,selection=[...selected];
 const bounds=(selection:ElementRef)=>getVisibleElementWithBounds({tracks:editor.timeline.getPreviewTracks()??editor.scenes.getActiveScene().tracks,selection,currentTime,canvasSize:canvas,mediaAssets:[]})!.bounds;
 const p0=bounds(f),q0=bounds(o),c0=bounds(carrierRef),off=makeFollowResolver(editor.scenes.getActiveScene().tracks,canvas)(link,currentTime)!;expect(off.scale).toBeCloseTo(1.3,6);expect(off.rotate).toBeCloseTo(30,6);
 const primary=v.plainPrimary?q0:p0,start={x:primary.cx,y:primary.cy},worldDelta={x:60,y:-40},end={x:start.x+worldDelta.x,y:start.y+worldDelta.y};
 const target={setPointerCapture(){captured=true;},hasPointerCapture(){return captured;},releasePointerCapture(){captured=false;}};const event=(p:Point)=>({clientX:p.x,clientY:p.y,pointerId:1,button:0,currentTarget:target,altKey:false,metaKey:true,shiftKey:false} as never);
 const ctrl=new PreviewInteractionController({depsRef:{current:{viewport:{screenToCanvas:({clientX,clientY})=>({x:clientX,y:clientY}),screenPixelsToLogicalThreshold:()=>({x:8,y:8})},scene:{getTracks:()=>editor.timeline.getPreviewTracks()??editor.scenes.getActiveScene().tracks,getCurrentTime:()=>currentTime,getMediaAssets:()=>[],getCanvasSize:()=>canvas},selection:{getSelected:()=>selection,setSelected:refs=>{selection=[...refs];},clearSelection:()=>{selection=[];},groupOf:()=>selected},timeline:{getElementsWithTracks:args=>editor.timeline.getElementsWithTracks({elements:[...args.elements]}),previewElements:updates=>editor.timeline.previewElements({updates}),commitPreview:()=>editor.timeline.commitPreview(),discardPreview:()=>editor.timeline.discardPreview(),beginDuplicate:()=>null,commitDuplicate:()=>{},discardDuplicate:()=>{}},playback:{getIsPlaying:()=>false,subscribe:()=>()=>{}},preview:{isMaskMode:()=>false}}}});
 const old=JSON.stringify(editor.scenes.getActiveScene().tracks);ctrl.onPointerDown(event(start));ctrl.onPointerMove(event(end));ctrl.onPointerUp(event(end));const p1=bounds(f),q1=bounds(o),c1=bounds(carrierRef),a={x:p1.cx-p0.cx,y:p1.cy-p0.cy},b={x:q1.cx-q0.cx,y:q1.cy-q0.cy},c={x:c1.cx-c0.cx,y:c1.cy-c0.cy};
 const proposed={...editor.scenes.getActiveScene().tracks.overlay[0].elements[0].params};
 ctrl.destroy();editor.command.undo();expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(old);expect(captured).toBe(false);
 console.log("FOLLOW GROUP",JSON.stringify({scenario:v.name,expected:worldDelta,follower:a,plain:b,carrier:c,authoredFollower:{x:proposed["transform.positionX"],y:proposed["transform.positionY"]}}));
 near(a,worldDelta);near(b,v.selected!=="single"?worldDelta:{x:0,y:0});
 near(c,v.selected==="carrier"?{x:v.carrierAnimated?0:worldDelta.x,y:worldDelta.y}:{x:0,y:0});
 if(v.selected==="carrier"&&!v.moveOff&&!v.carrierAnimated){expect(proposed["transform.positionX"]).toBe(params["transform.positionX"]);expect(proposed["transform.positionY"]).toBe(params["transform.positionY"]);}
}));
