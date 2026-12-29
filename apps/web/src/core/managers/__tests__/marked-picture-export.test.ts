import { beforeAll, expect, spyOn, test } from "bun:test";
import type { ExportOptions } from "@/export";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { SceneTracks, TScene, GraphicElement, EffectElement } from "@/timeline/types";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import type { AnyBaseNode } from "@/services/renderer/nodes/base-node";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let core: typeof import("@/core");
let timeline: typeof import("@/timeline/scenes");
let utils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
const S=120000;
const sec=(s:number)=>wasm.mediaTime({ticks:Math.round(s*S)});
beforeAll(async()=>{
 await installOpenCutWasm();
 core=await import("@/core");
 timeline=await import("@/timeline/scenes");
 utils=await import("@/timeline/element-utils");
 wasm=await import("@/wasm");
 (await import("@/effects/definitions")).registerDefaultEffects();
});
const makeMedia=(id:string)=>({id,name:id+".mp4",type:"video",duration:4,width:64,height:64,fps:30,hasAudio:false,file:new File([id],id+".mp4",{type:"video/mp4"}),url:"blob:"+id}) as MediaAsset;
const clip=(id:string,start:number,duration=2)=>({...utils.buildElementFromMedia({mediaId:id,mediaType:"video",name:id,duration:sec(duration),startTime:sec(start)}),id,trimEnd:sec(4-duration),sourceDuration:sec(4)}) as import("@/timeline").VideoElement;
function twoClipScene() {
 const scene=timeline.buildDefaultScene({name:"Two clips",isMain:true});
 scene.tracks.main={...scene.tracks.main,elements:[clip("a",0),clip("b",2)],transitions:[{id:"fade",fromElementId:"a",toElementId:"b",type:"gl.transition.fade",duration:sec(1),params:{}}]} as SceneTracks["main"];
 return scene;
}
function setup(scenes:TScene[],sceneId:string,mediaAssets:MediaAsset[]) {
 core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
 const project={metadata:{id:"marked-test",name:"Marked Picture",duration:sec(4),createdAt:new Date(0),updatedAt:new Date(0)},scenes,currentSceneId:sceneId,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:64,height:64},background:{type:"color",color:"#000000"}},version:1} as TProject;
 editor.project.setActiveProject({project});editor.scenes.setScenes({scenes,activeSceneId:sceneId});
 editor.media.setAssets({assets:mediaAssets});
 return {editor,project};
}
const renderer={width:64,height:64,fps:{numerator:30,denominator:1},videoCache:{getFrameAt:async()=>({canvas:{width:64,height:64},timestamp:0,duration:1/30}),shownFrame:()=>null}} as unknown as CanvasRenderer;
async function inspect(scene:AnyBaseNode,t:number){
 const {resolveRenderTree}=await import("@/services/renderer/resolve");
 const {TransitionNode}=await import("@/services/renderer/nodes/transition-node");
 const result=await resolveRenderTree({node:scene,renderer,time:sec(t),strict:true});
 const nodes:AnyBaseNode[]=[];function visit(node:AnyBaseNode){nodes.push(node);node.children.forEach(visit)}visit(scene);
 return {issues:result.issues,progress:nodes.filter((n):n is InstanceType<typeof TransitionNode>=>n instanceof TransitionNode).filter(n=>n.resolved).map(n=>n.resolved!.passes[0].uniforms.u_progress)};
}

test("real ProjectManager → RendererManager retains the original fade, both marked halves, and ordinary full/cache path",async()=>{
 const scene=twoClipScene();const assets=[makeMedia("a"),makeMedia("b")];const {editor}=setup([scene],scene.id,assets);
 const {SceneExporter}=await import("@/services/renderer/scene-exporter");
 const plan=await import("@/export/build/plan");
 const cache=spyOn(plan,"planBuild").mockResolvedValue(null);
 const log:Array<{offset:number;duration:number;progress:unknown;issues:unknown}>= [];
 const exporter=spyOn(SceneExporter.prototype,"export").mockImplementation(async function(this:InstanceType<typeof SceneExporter>,{rootNode}){
  const offset=(this as unknown as {sourceTimeOffset:number}).sourceTimeOffset;
  const at=await inspect(rootNode,offset/S);
  log.push({offset,duration:rootNode.duration,progress:at.progress,issues:at.issues});
  return new ArrayBuffer(8);
 });
 const orig=spyOn(editor.media,"withExportOriginals").mockResolvedValue(assets);
 try{
  const opts:ExportOptions={format:"mp4",quality:"high",includeAudio:false};
  const source=JSON.stringify(editor.scenes.getActiveScene().tracks);
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(log[0]).toEqual({offset:0,duration:4*S,progress:[],issues:[]});
  expect(cache).toHaveBeenCalledTimes(1);
  for(const [start,end,progress] of [[1.75,1.9,.25],[2.25,3,.75],[2.75,3.1,null]] as const){
   expect((await editor.project.export({options:{...opts,range:{start:sec(start),end:sec(end)}}})).success).toBe(true);
   expect(log.at(-1)).toEqual({offset:sec(start),duration:sec(end-start),progress:progress===null?[]:[progress],issues:[]});
  }
  expect(cache).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(source);
 }finally{cache.mockRestore();exporter.mockRestore();orig.mockRestore();}
});

test("missing fade handle fails actual export even when authored clip lies outside marks; unrelated offline clips do not",async()=>{
 const scene=twoClipScene();scene.tracks.main.elements.push(clip("outside",10));
 const {editor}=setup([scene],scene.id,[makeMedia("b")]);
 const {SceneExporter}=await import("@/services/renderer/scene-exporter");
 const exporter=spyOn(SceneExporter.prototype,"export").mockResolvedValue(new ArrayBuffer(8));
 const orig=spyOn(editor.media,"withExportOriginals").mockResolvedValue([makeMedia("b")]);
 try{
  const opts:ExportOptions={format:"webm",quality:"high",includeAudio:false};
  const bad=await editor.project.export({options:{...opts,range:{start:sec(2.25),end:sec(3)}}});
  expect(bad.success).toBe(false);
  if(!bad.success) expect(bad.error).toContain("a");
  expect(exporter).not.toHaveBeenCalled();
  const good=await editor.project.export({options:{...opts,range:{start:sec(2.75),end:sec(3)}}});
  expect(good.success).toBe(true);
  expect(exporter).toHaveBeenCalledTimes(1);
  // Symmetric pre-roll: the destination clip lies entirely after the last marked frame.
  editor.media.setAssets({assets:[makeMedia("a")]});
  orig.mockResolvedValue([makeMedia("a")]);
  const missingIncoming=await editor.project.export({options:{...opts,range:{start:sec(1.75),end:sec(1.9)}}});
  expect(missingIncoming.success).toBe(false);
  if(!missingIncoming.success) expect(missingIncoming.error).toContain("b");
  expect(exporter).toHaveBeenCalledTimes(1);
 }finally{exporter.mockRestore();orig.mockRestore();}
});

test("full compound graph keeps an inner fade under selected marks, without new proxy grouping or scene mutation",async()=>{
 const inner=twoClipScene();inner.isMain=false;inner.nested=true;inner.id="inner";
 const outer=timeline.buildDefaultScene({name:"Main",isMain:true});
 const holder={type:"graphic",id:"holder",name:"Compound",definitionId:"ai.Composition",startTime:sec(4),duration:sec(4),trimStart:sec(0),trimEnd:sec(0),params:{sceneId:inner.id,compound:true}} as GraphicElement;
 outer.tracks.overlay=[{id:"holder-track",type:"graphic",name:"Compound",hidden:false,elements:[holder]}];
 const {project}=setup([outer,inner],outer.id,[makeMedia("a"),makeMedia("b")]);
 const {flattenCompositions}=await import("@/montage/flatten");
 const {exportGroups}=await import("@/montage/layer-proxies");
 const {buildScene}=await import("@/services/renderer/scene-builder");
 const original=JSON.stringify(project.scenes);
 const settings=project.settings;
 const flattened=flattenCompositions({tracks:outer.tracks,scenes:project.scenes,canvas:settings.canvasSize,fps:30});
 const range={start:sec(6.25),end:sec(7)};
 expect(flattened.items).toHaveLength(0);
 expect(exportGroups(outer.tracks,{settings,scenes:project.scenes},range)).toEqual([]);
 const root=buildScene({tracks:flattened.tracks,mediaAssets:[makeMedia("a"),makeMedia("b")],duration:sec(.75),canvasSize:settings.canvasSize,background:settings.background});
 expect(await inspect(root,6.25)).toEqual({issues:[],progress:[.75]});
 expect(JSON.stringify(project.scenes)).toBe(original);
});

test("layer proxy preflight keeps exact original keys for current/held layer groups and skips distant groups",async()=>{
 const scene=twoClipScene();const tracks=scene.tracks;
 const layer={...utils.buildEffectElement({effectType:"studio.color",startTime:sec(1.5),duration:sec(1)}),id:"layer",transition:{id:"layer-fade",type:"gl.transition.fade",params:{}}} as EffectElement;
 tracks.overlay=[{id:"effect",name:"Adjustment",type:"effect",hidden:false,elements:[layer]},{id:"lower",name:"Graphics",type:"graphic",hidden:false,elements:[]}];
 const {proxyGroupsForPictureRange}=await import("@/montage/layer-proxies");
 const groups=[{key:"held",zTrack:"lower",items:[{id:"before",kind:"HookTitle",from:0,dur:2,props:{}}]},{key:"current",zTrack:"lower",items:[{id:"current",kind:"HookTitle",from:2.2,dur:.6,props:{}}]},{key:"distant",zTrack:"lower",items:[{id:"after",kind:"HookTitle",from:10,dur:2,props:{}}]}] as import("@/montage/layer-proxies").LayerGroup[];
 const snapshot=JSON.stringify(tracks);
 const selected=proxyGroupsForPictureRange(groups,tracks,30,{start:sec(2.25),end:sec(2.4)});
 expect(selected).toEqual([groups[0],groups[1]]);
 expect(selected[0]).toBe(groups[0]);
 expect(JSON.stringify(tracks)).toBe(snapshot);
});


test("full temporal effects, opacity keyframes and adjustment-layer effect order are sampled at original clip time", async()=>{
 const scene=twoClipScene();
 const {editor}=setup([scene],scene.id,[makeMedia("a"),makeMedia("b")]);
 const {effectsRegistry}=await import("@/effects");
 const type="test.marked.authored-clock";
 if(!effectsRegistry.has(type))effectsRegistry.register({key:type,definition:{type,name:"Clock",keywords:[],params:[{key:"amount",label:"Amount",type:"number",default:0,min:0,max:5,step:.1}],renderer:{passes:[],buildPasses:({time,effectParams})=>[{shader:"gaussian-blur",uniforms:{u_params:[Number(effectParams.amount),time?.progress??0,time?.time??0]}}]}}});
 const ref={trackId:scene.tracks.main.id,elementId:"b"};
 const one=editor.timeline.addClipEffect({...ref,effectType:type,params:{amount:0}});
 const two=editor.timeline.addClipEffect({...ref,effectType:type,params:{amount:2}});
 expect(one).not.toBe(two);
 editor.timeline.upsertEffectParamKeyframe({...ref,effectId:one!,paramKey:"amount",time:sec(0),value:1});
 editor.timeline.upsertEffectParamKeyframe({...ref,effectId:one!,paramKey:"amount",time:sec(2),value:3});
 editor.timeline.upsertKeyframes({keyframes:[{...ref,propertyPath:"opacity",time:sec(0),value:.5},{...ref,propertyPath:"opacity",time:sec(2),value:1}]});
 const layer={...utils.buildEffectElement({effectType:type,startTime:sec(0),duration:sec(4)}),id:"temporal-layer"} as EffectElement;
 editor.timeline.insertElement({element:layer,placement:{mode:"auto",trackType:"effect",newTrack:true}});
 const {SceneExporter}=await import("@/services/renderer/scene-exporter");
 const {buildScene}=await import("@/services/renderer/scene-builder");
 const {resolveRenderTree}=await import("@/services/renderer/resolve");
 const {VideoNode}=await import("@/services/renderer/nodes/video-node");
 const {EffectLayerNode}=await import("@/services/renderer/nodes/effect-layer-node");
 const read=async(root:AnyBaseNode,time:number)=>{
  const result=await resolveRenderTree({node:root,renderer,time,strict:true});
  const nodes:AnyBaseNode[]=[];function visit(node:AnyBaseNode){nodes.push(node);node.children.forEach(visit)}visit(root);
  const values=nodes.filter(node=>node instanceof VideoNode||node instanceof EffectLayerNode).map(node=>node.resolved).filter(Boolean);
  return {issues:result.issues,values:JSON.stringify(values)};
 };
 const assets=[makeMedia("a"),makeMedia("b")];
 const tracks=editor.scenes.getActiveScene().tracks;
 const before=JSON.stringify(tracks);
 const source=buildScene({tracks,mediaAssets:assets,duration:sec(4),canvasSize:{width:64,height:64},background:{type:"color",color:"#000"},isPreview:false});
 const expected=await read(source,sec(3));
 const seen:unknown[]=[];
 const exporter=spyOn(SceneExporter.prototype,"export").mockImplementation(async function(this:InstanceType<typeof SceneExporter>,{rootNode}){
  seen.push(await read(rootNode,(this as unknown as {sourceTimeOffset:number}).sourceTimeOffset));
  return new ArrayBuffer(8);
 });
 const orig=spyOn(editor.media,"withExportOriginals").mockResolvedValue(assets);
 try{
  expect((await editor.project.export({options:{format:"webm",quality:"high",range:{start:sec(3),end:sec(3.5)}}})).success).toBe(true);
  expect(seen).toEqual([expected]);expect(expected.issues).toEqual([]);
  expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(before);
 }finally{exporter.mockRestore();orig.mockRestore();}
});

test("actual export warns once when its explicitly selected original is absent and renders the usable editing file", async()=>{
 const scene=twoClipScene(),missing={...makeMedia("a"),editingOriginalId:"selected-camera-lost"},plain={...makeMedia("b"),editingOriginalId:null};
 const {editor}=setup([scene],scene.id,[missing,plain]);
 const {SceneExporter}=await import("@/services/renderer/scene-exporter");
 const plan=await import("@/export/build/plan");
 const {toast}=await import("sonner");
 const warning=spyOn(toast,"warning").mockImplementation(()=>0);
 const cache=spyOn(plan,"planBuild").mockResolvedValue(null);
 const exporter=spyOn(SceneExporter.prototype,"export").mockResolvedValue(new ArrayBuffer(8));
 try{
  const opts:ExportOptions={format:"webm",quality:"high",includeAudio:false};
  expect((await editor.media.withExportOriginals([missing]))[0].file).toBe(missing.file);
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(warning).toHaveBeenCalledTimes(1);
  expect(String(warning.mock.calls[0][0])).toContain("a.mp4");
  expect(String(warning.mock.calls[0][0])).toContain("editing cop");
  warning.mockClear();
  // An unrelated selected clip and later range must not get the warning.
  expect((await editor.project.export({options:{...opts,elements:{ids:["b"]}}})).success).toBe(true);
  expect(warning).not.toHaveBeenCalled();
  expect((await editor.project.export({options:{...opts,range:{start:sec(2.75),end:sec(3)}}})).success).toBe(true);
  expect(warning).not.toHaveBeenCalled();
  // During the authored fade, the old source is still actually needed.
  expect((await editor.project.export({options:{...opts,range:{start:sec(2.25),end:sec(2.4)}}})).success).toBe(true);
  expect(warning).toHaveBeenCalledTimes(1);
 }finally{warning.mockRestore();cache.mockRestore();exporter.mockRestore();core.EditorCore.reset()}
});

test("actual export original warning uses only this project's owner and the actual selected input", async()=>{
 const scene=twoClipScene(),a=makeMedia("a"),b={...makeMedia("b"),editingOriginalId:null};
 const {editor,project}=setup([scene],scene.id,[a,b]);
 const {SceneExporter}=await import("@/services/renderer/scene-exporter");
 const plan=await import("@/export/build/plan");
 const {toast}=await import("sonner");
 const damage=await import("@/relink/damaged");
 const decode=await import("@/media/mediabunny");
 const warning=spyOn(toast,"warning").mockImplementation(()=>0);
 const cache=spyOn(plan,"planBuild").mockResolvedValue(null);
 const exporter=spyOn(SceneExporter.prototype,"export").mockResolvedValue(new ArrayBuffer(8));
 const canDecode=spyOn(decode,"canDecodeVideoFile").mockResolvedValue(true);
 try{
  const opts:ExportOptions={format:"webm",quality:"high",includeAudio:false};
  // Another duplicate reuses a's ID but not its missing camera diagnostic.
  damage.markDamaged("other-original","Unrelated camera.mov",{originalOf:a.id,projectId:"other-project"});
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(warning).not.toHaveBeenCalled();
  // Preserve the existing warning for a known damaged legacy original in this project.
  damage.markDamaged("legacy-original","Actual legacy camera.mov",{originalOf:a.id,projectId:project.metadata.id});
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(warning).toHaveBeenCalledTimes(1);
  expect(String(warning.mock.calls[0][0])).toContain("Actual legacy camera.mov");
  warning.mockClear();
  editor.media.setAssets({assets:[{...a,editingOriginalId:null},b]});
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(warning).not.toHaveBeenCalled();
  // Explicit selected full source is available and actually used.
  const full = new File(["actual-camera"],"Camera.mov",{type:"video/quicktime"});
  const original=editor.media.rememberEditingOriginal({of:a,file:full});
  const preview={...a,editingOriginalId:original.id};
  editor.media.setAssets({assets:[preview,b]});
  expect((await editor.media.withExportOriginals([preview]))[0].file).toBe(full);
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(warning).not.toHaveBeenCalled();
  // A present but unreadable camera is a real fallback as well.
  canDecode.mockResolvedValue(false);
  expect((await editor.media.withExportOriginals([preview]))[0].file).toBe(preview.file);
  expect((await editor.project.export({options:opts})).success).toBe(true);
  expect(warning).toHaveBeenCalledTimes(1);
  expect(String(warning.mock.calls[0][0])).toContain("Camera.mov");
 }finally{damage.forgetDamaged("other-original",{originalOf:a.id,projectId:"other-project"});damage.forgetDamaged("legacy-original",{originalOf:a.id,projectId:project.metadata.id});warning.mockRestore();cache.mockRestore();exporter.mockRestore();canDecode.mockRestore();core.EditorCore.reset()}
});
