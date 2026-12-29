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
for(const {speed,head,tail,nested} of [{speed:1,head:.75,tail:0,nested:false},{speed:1,head:0,tail:.75,nested:false},{speed:2,head:0,tail:0,nested:false},{speed:.5,head:0,tail:0,nested:false},{speed:2,head:.5,tail:.5,nested:true}]) {
 test(`authored non-text visual preset clock survives compound ${speed}× head=${head} tail=${tail} nested=${nested}`,async()=>{
  const shape={...graphic("shape",4,presets),animations:{"anim.opacity":{keys:[{id:"a",time:tick(0),value:.75,segmentToNext:"linear",tangentMode:"flat"},{id:"b",time:tick(4),value:.95,segmentToNext:"linear",tangentMode:"flat"}]}}} as GraphicElement;
  const scenes=nested?[scene("leaf",[shape]),scene("inner",[holder("nested","leaf",1,4)])]:[scene("inner",[shape])];
  const project={tracks:tracks("main",[holder("outer","inner",speed,(4-head-tail)/speed,5,head/speed)]),scenes};const original=JSON.stringify(project);
  const actual=flattenCompositions(project).tracks,reference=tracks("reference",[shape]);
  for(const preview of [true,false]) {
   const pairs=[];for(const source of [.25,.75,1.25,2,2.75,3.25,3.75].filter(s=>s>=head&&s<4-tail)) {
    const a=await stateAt(actual,5+(source-head)/speed,preview),b=await stateAt(reference,source,preview);pairs.push({source,a,b});
   }
   console.log(`preset ${speed}× head=${head} tail=${tail} preview=${preview}`,JSON.stringify(pairs));
   for(const {a,b} of pairs) a.forEach((v,i)=>expect(v).toBeCloseTo(b[i],5));
  }
  expect(JSON.stringify(project)).toBe(original);
  const editable=flattenCompositions({...project,keepAiLayers:true}).tracks;const restored=[...editable.main.elements,...editable.overlay.flatMap(t=>t.elements as TimelineElement[])].find(e=>e.id==="shape")!;
  expect(Object.keys(restored.params).some(k=>k.startsWith("render.presetClock."))).toBe(false);
 });
}

test("a nested 2× speed within a second 2× compound composes the authored visual clock",async()=>{
 const shape=graphic("shape",4,presets),leaf=scene("leaf",[shape]),inner=scene("inner",[holder("nested","leaf",2,2)]);
 const actual=flattenCompositions({tracks:tracks("main",[holder("outer","inner",2,1,5)]),scenes:[inner,leaf]}).tracks;
 for(const preview of [true,false]) for(const source of [.25,.75,2,3.25]) {
  const a=await stateAt(actual,5+source/4,preview),b=await stateAt(tracks("reference",[shape]),source,preview);
  a.forEach((v,i)=>expect(v).toBeCloseTo(b[i],5));
 }
});

test("a copied parent In preset keeps parent placed time while the leaf's own Loop runs at source speed",async()=>{
 const shape=graphic("shape",4,{fill:"#777777","anim.loop":"pulse"}),inner=scene("inner",[shape]);
 const top=holder("outer","inner",2,2,5,0,{"anim.in":"fade","anim.inDuration":1});
 const actual=flattenCompositions({tracks:tracks("main",[top]),scenes:[inner]}).tracks;
 const own=tracks("reference",[shape]),parent=tracks("parent",[graphic("shape",2,{fill:"#777777","anim.in":"fade","anim.inDuration":1})]);
 for(const preview of [true,false]) for(const t of [.25,.75,1.25]) {
  const a=await stateAt(actual,5+t,preview),child=await stateAt(own,t*2,preview),expectedParent=await stateAt(parent,t,preview);
  expect(a[0]).toBeCloseTo(expectedParent[0],5);expect(a[1]).toBeCloseTo(child[1],5);
 }
});
